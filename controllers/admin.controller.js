import { User, USER_ROLES } from "../models/User.Schema.js";
import { Activity } from "../models/Activity.Schema.js";
import { PERMISSION_KEYS, isPermissionKey } from "../lib/features.js";
import { AppError } from "../utils/AppError.js";
import { sendApprovalEmail } from "../lib/mailer.js";
import { deleteUserAndImages } from "./user.controller.js";

const STATUS_FILTERS = {
  pending: { emailVerified: true, userVerified: false, isActive: true, role: { $ne: "admin" } },
  active: { emailVerified: true, isActive: true, $or: [{ userVerified: true }, { role: "admin" }] },
  blocked: { isActive: false },
  unverified: { emailVerified: false },
  all: {},
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const pageParams = (query) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  return { page, limit, skip: (page - 1) * limit };
};

async function findTarget(req) {
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError(404, "User not found", "USER_NOT_FOUND");
  return user;
}

function notSelf(req, user, action) {
  if (user._id.equals(req.user._id)) throw new AppError(400, `You can't ${action} your own account`, "SELF_ACTION");
}

/** GET /api/admin/stats — numbers for the dashboard header. */
export async function getStats(_req, res) {
  const [total, pending, active, blocked, unverified, unreadNotifications] = await Promise.all([
    User.countDocuments(),
    User.countDocuments(STATUS_FILTERS.pending),
    User.countDocuments(STATUS_FILTERS.active),
    User.countDocuments(STATUS_FILTERS.blocked),
    User.countDocuments(STATUS_FILTERS.unverified),
    Activity.countDocuments({ notifyAdmin: true, isRead: false }),
  ]);
  res.json({ success: true, stats: { total, pending, active, blocked, unverified, unreadNotifications } });
}

/** GET /api/admin/users?status=pending|active|blocked|unverified|all&search=&role=&page=&limit= */
export async function listUsers(req, res) {
  const status = req.query.status || "all";
  if (!STATUS_FILTERS[status]) throw new AppError(400, `status must be one of: ${Object.keys(STATUS_FILTERS).join(", ")}`, "INVALID_STATUS");

  const filter = { ...STATUS_FILTERS[status] };
  if (req.query.role) filter.role = req.query.role;
  if (req.query.search) {
    const re = new RegExp(escapeRegex(String(req.query.search).trim()), "i");
    filter.$and = [{ $or: [{ fullName: re }, { userName: re }, { email: re }, { phone: re }] }];
  }

  const { page, limit, skip } = pageParams(req.query);
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);
  res.json({ success: true, users, total, page, pages: Math.ceil(total / limit) || 1 });
}

/** GET /api/admin/users/:id */
export async function getUser(req, res) {
  const user = await User.findById(req.params.id).populate("approvedBy", "fullName userName");
  if (!user) throw new AppError(404, "User not found", "USER_NOT_FOUND");
  res.json({ success: true, user });
}

/** PATCH /api/admin/users/:id/approve  { permissions?: ["blogs.create", ...] } — gives dashboard access. */
export async function approveUser(req, res) {
  const user = await findTarget(req);
  if (!user.emailVerified) throw new AppError(400, "This user hasn't verified their email yet", "EMAIL_NOT_VERIFIED");

  const perms = req.body?.permissions;
  if (Array.isArray(perms)) user.permissions = validPermissionKeys(perms);

  const wasApproved = user.userVerified;
  user.userVerified = true;
  user.isActive = true;
  user.approvedAt = new Date();
  user.approvedBy = req.user._id;
  await user.save();

  if (!wasApproved) {
    sendApprovalEmail({ to: user.email, name: user.fullName }).catch((e) => console.error("Approval email failed:", e.message));
  }
  res.json({ success: true, message: `${user.fullName} approved`, user });
}

/** PATCH /api/admin/users/:id/revoke — back to "pending", removes dashboard access. */
export async function revokeApproval(req, res) {
  const user = await findTarget(req);
  notSelf(req, user, "revoke");
  user.userVerified = false;
  user.approvedAt = undefined;
  user.approvedBy = undefined;
  await user.save();
  res.json({ success: true, message: `${user.fullName}'s access was revoked`, user });
}

/** PATCH /api/admin/users/:id/status  { isActive: boolean } — block / unblock. */
export async function setActive(req, res) {
  if (typeof req.body?.isActive !== "boolean") throw new AppError(400, "isActive (true/false) is required", "MISSING_FIELDS");
  const user = await findTarget(req);
  notSelf(req, user, "block");
  user.isActive = req.body.isActive;
  await user.save();
  res.json({ success: true, message: `${user.fullName} ${user.isActive ? "unblocked" : "blocked"}`, user });
}

/** PATCH /api/admin/users/:id/role  { role: "admin" | "editor" } */
export async function setRole(req, res) {
  const role = req.body?.role;
  if (!USER_ROLES.includes(role)) throw new AppError(400, `role must be one of: ${USER_ROLES.join(", ")}`, "INVALID_ROLE");
  const user = await findTarget(req);
  notSelf(req, user, "change the role of");
  user.role = role;
  if (role === "admin") user.userVerified = true;
  // A new editor starts with no features; the admin assigns them from the Permissions tab
  user.permissions = [];
  await user.save();
  res.json({ success: true, message: `${user.fullName} is now ${role}`, user });
}

/** DELETE /api/admin/users/:id */
export async function deleteUser(req, res) {
  const user = await findTarget(req);
  notSelf(req, user, "delete");
  await deleteUserAndImages(user);
  res.json({ success: true, message: `${user.fullName} deleted` });
}

/** GET /api/admin/users/:id/activity */
export async function getUserActivity(req, res) {
  const { page, limit, skip } = pageParams(req.query);
  const filter = { user: req.params.id };
  const [items, total] = await Promise.all([
    Activity.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Activity.countDocuments(filter),
  ]);
  res.json({ success: true, activities: items, total, page, pages: Math.ceil(total / limit) || 1 });
}

/* ------------------------- user permissions ------------------------- */

/** Only keys registered in lib/features.js are accepted. Returned in registry order. */
function validPermissionKeys(keys) {
  const clean = [...new Set(keys.map((k) => String(k).trim().toLowerCase()).filter(Boolean))];
  const unknown = clean.filter((k) => !isPermissionKey(k));
  if (unknown.length) throw new AppError(400, `Unknown permission(s): ${unknown.join(", ")}`, "UNKNOWN_PERMISSION", { unknown });
  return PERMISSION_KEYS.filter((k) => clean.includes(k));
}

function assertEmployee(user) {
  if (user.role === "admin") throw new AppError(400, "Admins already have every feature", "ADMIN_HAS_ALL");
}

/** PUT /api/admin/users/:id/permissions  { permissions: [...] } — replaces the whole list. */
export async function setUserPermissions(req, res) {
  if (!Array.isArray(req.body?.permissions)) throw new AppError(400, "permissions must be an array of keys", "MISSING_FIELDS");
  const user = await findTarget(req);
  assertEmployee(user);
  user.permissions = validPermissionKeys(req.body.permissions);
  await user.save();
  res.json({ success: true, message: `Features updated for ${user.fullName}`, user });
}

/** POST /api/admin/users/:id/permissions  { key } — grant one. */
export async function grantPermission(req, res) {
  const [key] = validPermissionKeys([req.body?.key ?? ""].filter(Boolean));
  if (!key) throw new AppError(400, "key is required", "MISSING_FIELDS");
  assertEmployee(await findTarget(req));
  const user = await User.findByIdAndUpdate(req.params.id, { $addToSet: { permissions: key } }, { returnDocument: "after" });
  if (!user) throw new AppError(404, "User not found", "USER_NOT_FOUND");
  res.json({ success: true, message: `Granted ${key}`, user });
}

/** DELETE /api/admin/users/:id/permissions/:key — revoke one. */
export async function revokePermission(req, res) {
  const key = String(req.params.key).toLowerCase();
  const user = await User.findByIdAndUpdate(req.params.id, { $pull: { permissions: key } }, { returnDocument: "after" });
  if (!user) throw new AppError(404, "User not found", "USER_NOT_FOUND");
  res.json({ success: true, message: `Revoked ${key}`, user });
}
