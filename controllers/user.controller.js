import { User } from "../models/User.Schema.js";
import { Image } from "../models/Image.Schema.js";
import { AppError, requireFields, pick } from "../utils/AppError.js";
import { signToken, nextStep } from "../utils/jwt.js";
import { diffFields, logActivity } from "../lib/activity.js";
import { sendEmailChangedNotice } from "../lib/mailer.js";
import { saveImage, deleteImageFile } from "../lib/storage.js";
import { issueOtp, OTP_ERRORS } from "./auth.controller.js";
import { config } from "../lib/config.js";

const PROFILE_FIELDS = ["fullName", "userName", "phone", "userBio"];
const TRACKED_FIELDS = ["fullName", "userName", "phone"]; // admin is notified when these change

/**
 * PATCH /api/users/me  { fullName?, userName?, phone?, userBio? }
 * Email is changed separately (needs OTP), see requestEmailChange.
 */
export async function updateMe(req, res) {
  const body = req.body ?? {};
  if ("email" in body) {
    throw new AppError(400, "To change your email use POST /api/users/me/email (OTP verification required)", "EMAIL_CHANGE_NEEDS_OTP");
  }
  const updates = pick(body, PROFILE_FIELDS);
  if (!Object.keys(updates).length) throw new AppError(400, `Nothing to update. Allowed: ${PROFILE_FIELDS.join(", ")}`, "NO_CHANGES");

  if (updates.userName !== undefined) updates.userName = String(updates.userName).trim().toLowerCase();
  if (updates.phone === "") updates.phone = undefined;

  const user = req.user;
  const before = user.toObject();
  Object.assign(user, updates);
  await user.save(); // duplicate username → 409 from the error handler

  const changes = diffFields(before, user.toObject(), TRACKED_FIELDS);
  if (changes.length) await logActivity({ user, action: "profile_updated", changes, req });

  res.json({ success: true, message: "Profile updated", user });
}

/**
 * POST /api/users/me/email  { newEmail, password }
 * Sends an OTP to the NEW address. The email changes only after verifyEmailChange.
 */
export async function requestEmailChange(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["newEmail", "password"]);
  const newEmail = String(body.newEmail).trim().toLowerCase();

  const user = await User.findById(req.user._id).select("+password +otp +otpPurpose +otpExpiry +otpAttempts +otpLastSentAt +pendingEmail");
  if (!(await user.comparePassword(body.password))) throw new AppError(401, "Incorrect password", "INVALID_PASSWORD");
  if (newEmail === user.email) throw new AppError(400, "This is already your email", "SAME_EMAIL");
  if (await User.exists({ email: newEmail })) throw new AppError(409, "This email is already used by another account", "EMAIL_TAKEN");

  user.pendingEmail = newEmail;
  await user.validate(["pendingEmail"]);
  await issueOtp(user, "change_email", newEmail);

  res.json({ success: true, message: `We've sent a 6-digit code to ${newEmail}`, pendingEmail: newEmail });
}

/** POST /api/users/me/email/verify  { otp } */
export async function verifyEmailChange(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["otp"]);

  const user = await User.findById(req.user._id).select("+otp +otpPurpose +otpExpiry +otpAttempts +pendingEmail");
  if (!user.pendingEmail) throw new AppError(400, "No email change was requested", "NO_PENDING_EMAIL");

  const result = await user.verifyOtp(body.otp, "change_email");
  if (result !== "ok") throw new AppError(400, OTP_ERRORS[result], `OTP_${result.toUpperCase()}`);

  if (await User.exists({ email: user.pendingEmail, _id: { $ne: user._id } })) {
    throw new AppError(409, "This email is already used by another account", "EMAIL_TAKEN");
  }

  const oldEmail = user.email;
  user.email = user.pendingEmail;
  user.pendingEmail = undefined;
  await user.save();

  await logActivity({ user, action: "email_changed", changes: [{ field: "email", from: oldEmail, to: user.email }], req });
  sendEmailChangedNotice({ to: oldEmail, name: user.fullName, newEmail: user.email }).catch((e) => console.error("Email notice failed:", e.message));

  res.json({ success: true, message: "Email updated", user });
}

/** PATCH /api/users/me/password  { currentPassword, newPassword } — returns a new token (old ones stop working). */
export async function changePassword(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["currentPassword", "newPassword"]);

  const user = await User.findById(req.user._id).select("+password");
  if (!(await user.comparePassword(body.currentPassword))) throw new AppError(401, "Current password is incorrect", "INVALID_PASSWORD");
  if (body.currentPassword === body.newPassword) throw new AppError(400, "New password must be different", "SAME_PASSWORD");

  user.password = body.newPassword;
  await user.save();

  res.json({ success: true, message: "Password changed", token: signToken(user), expiresIn: config.jwtExpiresIn, next: nextStep(user) });
}

/** Removes the user's current profile picture (file + Image record). */
async function removeAvatar(user) {
  if (!user.userProfileImageId) return;
  const old = await Image.findById(user.userProfileImageId);
  if (old) {
    await deleteImageFile(old.relativePath);
    await old.deleteOne();
  }
  user.userProfileImageId = undefined;
  user.userProfileImage = "";
}

/** PUT /api/users/me/avatar  multipart field "image" — saved as UPLOAD_ROOT/<username>/avatar.<ext> */
export async function uploadAvatar(req, res) {
  if (!req.file) throw new AppError(400, 'Please attach an image in the "image" field', "NO_FILE");
  const user = req.user;

  const saved = await saveImage(req.file, user.userName, `avatar-${Date.now().toString(36)}`);
  const image = await Image.create({ ...saved, owner: user._id, category: "avatar", alt: `${user.fullName} profile picture` });

  await removeAvatar(user);
  user.userProfileImageId = image._id;
  user.userProfileImage = image.url;
  await user.save();

  res.json({ success: true, message: "Profile picture updated", user, image });
}

/** DELETE /api/users/me/avatar */
export async function deleteAvatar(req, res) {
  await removeAvatar(req.user);
  await req.user.save();
  res.json({ success: true, message: "Profile picture removed", user: req.user });
}

/** Deletes a user, their image files and Image records. Used by deleteMe and the admin route. */
export async function deleteUserAndImages(user) {
  const images = await Image.find({ owner: user._id });
  await Promise.all(images.map((img) => deleteImageFile(img.relativePath)));
  await Image.deleteMany({ owner: user._id });
  await user.deleteOne();
}

/** DELETE /api/users/me  { password } */
export async function deleteMe(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["password"]);

  const user = await User.findById(req.user._id).select("+password");
  if (!(await user.comparePassword(body.password))) throw new AppError(401, "Incorrect password", "INVALID_PASSWORD");
  if (user.role === "admin" && (await User.countDocuments({ role: "admin" })) <= 1) {
    throw new AppError(400, "You are the only admin. Make someone else admin before deleting your account.", "LAST_ADMIN");
  }

  await logActivity({ user, action: "account_deleted", message: `${user.fullName} (@${user.userName}) deleted their account`, req });
  await deleteUserAndImages(user);

  res.json({ success: true, message: "Your account has been deleted" });
}
