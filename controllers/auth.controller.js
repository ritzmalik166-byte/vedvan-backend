import { User } from "../models/User.Schema.js";
import { AppError, requireFields } from "../utils/AppError.js";
import { signToken, nextStep } from "../utils/jwt.js";
import { sendOtpEmail } from "../lib/mailer.js";
import { logActivity } from "../lib/activity.js";
import { config } from "../lib/config.js";

const OTP_FIELDS = "+otp +otpPurpose +otpExpiry +otpAttempts +otpLastSentAt";

const normEmail = (v) => String(v || "").trim().toLowerCase();

const authResponse = (user, extra = {}) => ({
  success: true,
  token: signToken(user),
  expiresIn: config.jwtExpiresIn,
  next: nextStep(user),
  user,
  ...extra,
});

/** Creates + emails an OTP, respecting the resend cooldown. Saves the user. */
export async function issueOtp(user, purpose, to = user.email) {
  const wait = user.otpCooldownLeft();
  if (wait > 0) {
    throw new AppError(429, `Please wait ${wait}s before requesting a new code`, "OTP_COOLDOWN", { retryAfter: wait });
  }
  const otp = await user.setOtp(purpose);
  await user.save();
  await sendOtpEmail({ to, name: user.fullName, otp, purpose });
}

export const OTP_ERRORS = {
  invalid: "Invalid code",
  expired: "This code has expired, please request a new one",
  too_many_attempts: "Too many wrong attempts, please request a new code",
};

/**
 * POST /api/auth/register
 * Step 1 of sign-up: creates the account (email not verified yet) and emails an OTP.
 * If the email was registered before but never verified, the details are updated and a new OTP is sent.
 */
export async function register(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["fullName", "userName", "email", "password"]);

  const email = normEmail(body.email);
  const userName = String(body.userName).trim().toLowerCase();

  let user = await User.findOne({ email }).select(OTP_FIELDS);
  if (user?.emailVerified) {
    throw new AppError(409, "An account with this email already exists. Please log in.", "EMAIL_TAKEN");
  }

  const nameTaken = await User.exists({ userName, ...(user && { _id: { $ne: user._id } }) });
  if (nameTaken) throw new AppError(409, "This username is already taken", "USERNAME_TAKEN");

  if (user) {
    Object.assign(user, { fullName: body.fullName, userName, phone: body.phone || undefined, password: body.password });
  } else {
    user = new User({
      fullName: body.fullName,
      userName,
      email,
      phone: body.phone || undefined,
      password: body.password,
    });
  }
  await user.validate();
  await issueOtp(user, "verify_email");

  res.status(201).json({
    success: true,
    message: `We've sent a 6-digit code to ${email}`,
    email,
    otpExpiresInMinutes: config.otpExpiryMinutes,
  });
}

/**
 * POST /api/auth/verify-email  { email, otp }
 * Step 2 of sign-up. On success the account waits for admin approval.
 * Returns a token so the frontend can show the "pending approval" page.
 */
export async function verifyEmail(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["email", "otp"]);

  const user = await User.findOne({ email: normEmail(body.email) }).select(OTP_FIELDS);
  if (!user) throw new AppError(400, "Invalid code", "OTP_INVALID");
  if (user.emailVerified) throw new AppError(400, "This email is already verified. Please log in.", "ALREADY_VERIFIED");

  const result = await user.verifyOtp(body.otp, "verify_email");
  if (result !== "ok") throw new AppError(400, OTP_ERRORS[result], `OTP_${result.toUpperCase()}`);

  user.emailVerified = true;
  await user.save();

  await logActivity({
    user,
    action: "user_registered",
    message: `New user ${user.fullName} (@${user.userName}, ${user.email}) verified their email and is waiting for approval`,
    req,
  });

  res.json(authResponse(user, { message: "Email verified. Your account is now waiting for admin approval." }));
}

/** POST /api/auth/resend-otp  { email } — for sign-up verification. */
export async function resendOtp(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["email"]);

  const user = await User.findOne({ email: normEmail(body.email) }).select(OTP_FIELDS);
  // Same reply whether or not the account exists, so emails can't be probed
  if (user && !user.emailVerified) await issueOtp(user, "verify_email");

  res.json({ success: true, message: "If this email is waiting for verification, a new code has been sent." });
}

/**
 * POST /api/auth/login  { identifier, password }
 * identifier can be the email or the username. Returns a JWT valid for JWT_EXPIRES_IN (7 days).
 */
export async function login(req, res) {
  const body = req.body ?? {};
  const identifier = String(body.identifier || body.email || body.userName || "").trim().toLowerCase();
  if (!identifier || !body.password) throw new AppError(400, "Email/username and password are required", "MISSING_FIELDS");

  const user = await User.findOne({ $or: [{ email: identifier }, { userName: identifier }] }).select(`+password ${OTP_FIELDS}`);
  if (!user || !(await user.comparePassword(body.password))) {
    throw new AppError(401, "Incorrect email/username or password", "INVALID_CREDENTIALS");
  }
  if (!user.isActive) throw new AppError(403, "Your account has been blocked. Please contact the admin.", "ACCOUNT_BLOCKED");

  if (!user.emailVerified) {
    // Send a fresh code (unless one was just sent) and ask the frontend to show the OTP screen
    if (user.otpCooldownLeft() === 0) await issueOtp(user, "verify_email");
    throw new AppError(403, "Please verify your email. We've sent you a code.", "EMAIL_NOT_VERIFIED", { email: user.email });
  }

  user.lastLoginAt = new Date();
  await User.updateOne({ _id: user._id }, { lastLoginAt: user.lastLoginAt });

  res.json(authResponse(user));
}

/** GET /api/auth/me — used for auto-login. Works for pending users too (check `next`). */
export async function getMe(req, res) {
  res.json({ success: true, next: nextStep(req.user), user: req.user });
}

/** POST /api/auth/logout — JWTs are stateless; the frontend deletes its token. */
export async function logout(_req, res) {
  res.json({ success: true, message: "Logged out" });
}
