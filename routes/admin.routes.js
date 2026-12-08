import { Router } from "express";
import { protect, requireAdmin } from "../middleware/auth.js";
import {
  getStats,
  listUsers,
  getUser,
  approveUser,
  revokeApproval,
  setActive,
  setRole,
  deleteUser,
  getUserActivity,
  setUserPermissions,
  grantPermission,
  revokePermission,
} from "../controllers/admin.controller.js";
import { listPermissions } from "../controllers/permission.controller.js";
import { listNotifications, unreadCount, markRead, markAllRead, deleteNotification } from "../controllers/activity.controller.js";

const router = Router();

router.use(protect, requireAdmin);

router.get("/stats", getStats);

// Users & approvals
router.get("/users", listUsers);
router.get("/users/:id", getUser);
router.patch("/users/:id/approve", approveUser);
router.patch("/users/:id/revoke", revokeApproval);
router.patch("/users/:id/status", setActive);
router.patch("/users/:id/role", setRole);
router.delete("/users/:id", deleteUser);
router.get("/users/:id/activity", getUserActivity);

// Features given to an employee (keys from lib/features.js)
router.put("/users/:id/permissions", setUserPermissions);
router.post("/users/:id/permissions", grantPermission);
router.delete("/users/:id/permissions/:key", revokePermission);

// Registered features (read-only: they are defined in lib/features.js)
router.get("/permissions", listPermissions);

// Notifications (activity of users: name / username / email / phone changes, new sign-ups)
router.get("/notifications", listNotifications);
router.get("/notifications/unread-count", unreadCount);
router.patch("/notifications/read-all", markAllRead);
router.patch("/notifications/:id/read", markRead);
router.delete("/notifications/:id", deleteNotification);

export default router;
