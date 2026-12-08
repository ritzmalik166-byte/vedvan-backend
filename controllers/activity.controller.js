import { Activity } from "../models/Activity.Schema.js";
import { AppError } from "../utils/AppError.js";
import { pageParams } from "./admin.controller.js";

/** GET /api/admin/notifications?unread=true&action=&page=&limit= */
export async function listNotifications(req, res) {
  const filter = { notifyAdmin: true };
  if (req.query.unread === "true") filter.isRead = false;
  if (req.query.action) filter.action = req.query.action;

  const { page, limit, skip } = pageParams(req.query);
  const [notifications, total, unread] = await Promise.all([
    Activity.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate("user", "fullName userName email userProfileImage"),
    Activity.countDocuments(filter),
    Activity.countDocuments({ notifyAdmin: true, isRead: false }),
  ]);
  res.json({ success: true, notifications, total, unread, page, pages: Math.ceil(total / limit) || 1 });
}

/** GET /api/admin/notifications/unread-count */
export async function unreadCount(_req, res) {
  res.json({ success: true, unread: await Activity.countDocuments({ notifyAdmin: true, isRead: false }) });
}

/** PATCH /api/admin/notifications/:id/read */
export async function markRead(req, res) {
  const notification = await Activity.findOneAndUpdate(
    { _id: req.params.id, notifyAdmin: true },
    { isRead: true, readAt: new Date(), readBy: req.user._id },
    { returnDocument: "after" }
  );
  if (!notification) throw new AppError(404, "Notification not found", "NOT_FOUND");
  res.json({ success: true, notification });
}

/** PATCH /api/admin/notifications/read-all */
export async function markAllRead(req, res) {
  const { modifiedCount } = await Activity.updateMany(
    { notifyAdmin: true, isRead: false },
    { isRead: true, readAt: new Date(), readBy: req.user._id }
  );
  res.json({ success: true, message: `${modifiedCount} notification(s) marked as read` });
}

/** DELETE /api/admin/notifications/:id */
export async function deleteNotification(req, res) {
  const deleted = await Activity.findByIdAndDelete(req.params.id);
  if (!deleted) throw new AppError(404, "Notification not found", "NOT_FOUND");
  res.json({ success: true, message: "Notification deleted" });
}
