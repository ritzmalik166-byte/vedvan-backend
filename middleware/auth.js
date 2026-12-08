import { User } from "../models/User.Schema.js";
import { AppError } from "../utils/AppError.js";
import { verifyToken } from "../utils/jwt.js";
import { FEATURES, featurePermissionKeys } from "../lib/features.js";

/** Requires "Authorization: Bearer <token>". Sets req.user. Allows users still waiting for approval. */
export async function protect(req, _res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  if (!token) throw new AppError(401, "Please log in to continue", "NO_TOKEN");

  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    const expired = err.name === "TokenExpiredError";
    throw new AppError(401, expired ? "Your session has expired, please log in again" : "Invalid session, please log in again", expired ? "TOKEN_EXPIRED" : "INVALID_TOKEN");
  }

  const user = await User.findById(payload.sub).select("+passwordChangedAt");
  if (!user) throw new AppError(401, "This account no longer exists", "USER_NOT_FOUND");

  // Tokens issued before a password change stop working
  if (user.passwordChangedAt && payload.iat * 1000 < user.passwordChangedAt.getTime()) {
    throw new AppError(401, "Your password was changed, please log in again", "PASSWORD_CHANGED");
  }
  if (!user.isActive) throw new AppError(403, "Your account has been blocked. Please contact the admin.", "ACCOUNT_BLOCKED");
  if (!user.emailVerified) throw new AppError(403, "Please verify your email first", "EMAIL_NOT_VERIFIED");

  req.user = user;
  next();
}

/** Only users approved by an admin (dashboard access). Use after protect. */
export function requireApproved(req, _res, next) {
  if (req.user.role !== "admin" && !req.user.userVerified) {
    throw new AppError(403, "Your account is waiting for admin approval", "APPROVAL_PENDING");
  }
  next();
}

/** Only admins. Use after protect. */
export function requireAdmin(req, _res, next) {
  if (req.user.role !== "admin") throw new AppError(403, "Admin access only", "ADMIN_ONLY");
  next();
}

/** Requires every listed permission key (admins always pass). Use after protect + requireApproved. */
export const requirePermission =
  (...keys) =>
  (req, _res, next) => {
    if (!req.user.hasPermission(...keys)) {
      throw new AppError(403, `You don't have permission: ${keys.join(", ")}`, "PERMISSION_DENIED", { required: keys });
    }
    next();
  };

/** Sets req.user when a valid token is sent, but never blocks the request (public pages). */
export async function optionalAuth(req, _res, next) {
  const header = req.get("authorization") || "";
  if (!header.startsWith("Bearer ")) return next();
  try {
    await protect(req, _res, () => {});
  } catch {
    req.user = undefined;
  }
  next();
}

/** Requires at least one of the listed permission keys (admins always pass). Use after protect + requireApproved. */
export const requireAnyPermission =
  (...keys) =>
  (req, _res, next) => {
    if (!keys.some((k) => req.user.hasPermission(k))) {
      throw new AppError(403, `You need one of these permissions: ${keys.join(", ")}`, "PERMISSION_DENIED", { required: keys });
    }
    next();
  };

/**
 * Requires access to a feature from lib/features.js (any of its permissions; admins always pass).
 * Use after protect + requireApproved, e.g. requireFeature("blogs").
 */
export const requireFeature = (featureKey) => {
  const keys = featurePermissionKeys(featureKey);
  if (!keys.length) throw new Error(`Unknown feature "${featureKey}" (see lib/features.js)`);
  const name = FEATURES.find((f) => f.key === featureKey).name;
  return (req, _res, next) => {
    if (!keys.some((k) => req.user.hasPermission(k))) {
      throw new AppError(403, `You don't have access to ${name}. Ask an admin to assign it to you.`, "FEATURE_DENIED", { feature: featureKey });
    }
    next();
  };
};
