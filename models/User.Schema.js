import { Schema, model } from "mongoose";
import bcrypt from "bcrypt";
import crypto from "crypto";
import { config } from "../lib/config.js";
import { accessFor, isPermissionKey } from "../lib/features.js";

export const USER_ROLES = ["admin", "editor"];
export const OTP_PURPOSES = ["verify_email", "change_email"];

const EMAIL_RE = /^\S+@\S+\.\S+$/;

const UserSchema = new Schema(
  {
    fullName: {
      type: String,
      required: [true, "Full name is required"],
      trim: true,
      maxlength: 100,
    },
    userName: {
      type: String,
      required: [true, "Username is required"],
      unique: true,
      lowercase: true,
      trim: true,
      minlength: [3, "Username must be at least 3 characters"],
      maxlength: [30, "Username can be at most 30 characters"],
      // Must start with a letter/number (also keeps the upload folder name safe)
      match: [/^[a-z0-9][a-z0-9._]*$/, "Username can contain letters, numbers, dot and underscore, and must start with a letter or number"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [EMAIL_RE, "Please enter a valid email"],
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [8, "Password must be at least 8 characters"],
      select: false,
    },
    phone: {
      type: String,
      trim: true,
      match: [/^\+?[0-9\s-]{7,15}$/, "Please enter a valid phone number"],
    },

    userProfileImage: { type: String, default: "", trim: true }, // public URL
    userProfileImageId: { type: Schema.Types.ObjectId, ref: "Image" },
    userBio: { type: String, trim: true, maxlength: 300 },

    role: { type: String, enum: USER_ROLES, default: "editor", index: true },
    permissions: [{ type: String, trim: true, lowercase: true }], // Permission keys from lib/features.js, e.g. "blogs.create" (unused for admins)

    // Account state:  email OTP → emailVerified,  admin approval → userVerified
    emailVerified: { type: Boolean, default: false },
    userVerified: { type: Boolean, default: false },
    approvedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    isActive: { type: Boolean, default: true }, // false = blocked by admin

    // OTP (stored hashed)
    otp: { type: String, select: false },
    otpPurpose: { type: String, enum: OTP_PURPOSES, select: false },
    otpExpiry: { type: Date, select: false },
    otpAttempts: { type: Number, default: 0, select: false },
    otpLastSentAt: { type: Date, select: false },
    pendingEmail: { type: String, lowercase: true, trim: true, match: [EMAIL_RE, "Please enter a valid email"], select: false },

    lastLoginAt: { type: Date },
    passwordChangedAt: { type: Date, select: false },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(_doc, ret) {
        for (const k of ["password", "otp", "otpPurpose", "otpExpiry", "otpAttempts", "otpLastSentAt", "pendingEmail", "passwordChangedAt", "__v"]) {
          delete ret[k];
        }
        return ret;
      },
    },
  }
);

UserSchema.index({ emailVerified: 1, userVerified: 1, isActive: 1 });

/** Features + permission keys this user can use (admins: all). Sent to the frontend to build the menu. */
UserSchema.virtual("access").get(function () {
  return accessFor(this);
});

/** "email_unverified" | "blocked" | "pending" | "active" */
UserSchema.virtual("accountStatus").get(function () {
  if (!this.emailVerified) return "email_unverified";
  if (this.isActive === false) return "blocked";
  if (this.role !== "admin" && !this.userVerified) return "pending";
  return "active";
});

// Hash the password whenever it is set or changed.
UserSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, config.bcryptRounds);
  // 1s in the past so a token issued right after the change is still valid
  if (!this.isNew) this.passwordChangedAt = new Date(Date.now() - 1000);
});

// Requires the password field: User.findOne(...).select("+password")
UserSchema.methods.comparePassword = function (candidate) {
  if (!candidate || !this.password) return Promise.resolve(false);
  return bcrypt.compare(String(candidate), this.password);
};

UserSchema.methods.hasPermission = function (...keys) {
  if (this.role === "admin") return true;
  return keys.every((k) => isPermissionKey(k) && this.permissions?.includes(k));
};

/** Seconds left before another OTP may be sent (requires +otpLastSentAt). */
UserSchema.methods.otpCooldownLeft = function () {
  if (!this.otpLastSentAt) return 0;
  const left = config.otpResendSeconds - Math.floor((Date.now() - this.otpLastSentAt.getTime()) / 1000);
  return Math.max(0, left);
};

/** Creates a 6-digit OTP, stores its hash and returns the plain code. Call save() afterwards. */
UserSchema.methods.setOtp = async function (purpose) {
  const plain = String(crypto.randomInt(100000, 1000000));
  this.otp = await bcrypt.hash(plain, config.bcryptRounds);
  this.otpPurpose = purpose;
  this.otpExpiry = new Date(Date.now() + config.otpExpiryMinutes * 60 * 1000);
  this.otpAttempts = 0;
  this.otpLastSentAt = new Date();
  return plain;
};

/**
 * Checks an OTP. Requires: .select("+otp +otpPurpose +otpExpiry +otpAttempts")
 * Returns "ok" | "invalid" | "expired" | "too_many_attempts". Saves the user.
 */
UserSchema.methods.verifyOtp = async function (candidate, purpose) {
  if (!this.otp || this.otpPurpose !== purpose) return "invalid";
  if (!this.otpExpiry || this.otpExpiry < new Date()) return "expired";
  if (this.otpAttempts >= config.otpMaxAttempts) return "too_many_attempts";

  const ok = await bcrypt.compare(String(candidate || ""), this.otp);
  if (ok) {
    this.otp = undefined;
    this.otpPurpose = undefined;
    this.otpExpiry = undefined;
    this.otpAttempts = 0;
  } else {
    this.otpAttempts += 1;
  }
  await this.save();
  return ok ? "ok" : "invalid";
};

export const User = model("User", UserSchema);
