import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect, requireApproved, requirePermission, requireAnyPermission, requireFeature, optionalAuth } from "../middleware/auth.js";
import { blogUpload } from "../lib/blogStorage.js";
import {
  listBlogs,
  getBlogBySlug,
  listManageBlogs,
  getManageBlog,
  createBlog,
  updateBlog,
  deleteBlog,
  getAnalytics,
  recordBlogView,
  listBlogActivity,
} from "../controllers/blog.controller.js";

const router = Router();
const signedIn = [protect, requireApproved];

// Dashboard (declared before "/:slug" so these paths aren't read as slugs)
router.get("/manage", ...signedIn, requireFeature("blogs"), listManageBlogs);
router.get("/manage/:id", ...signedIn, requireAnyPermission("blogs.create", "blogs.edit"), getManageBlog);
router.get("/analytics", ...signedIn, requirePermission("analytics.view"), getAnalytics);
router.get("/activity", ...signedIn, requirePermission("activity.view"), listBlogActivity);

// Write: permission is checked before the upload is even read
router.post("/", ...signedIn, requirePermission("blogs.create"), blogUpload.single("cover"), createBlog);
router.patch("/:id", ...signedIn, requirePermission("blogs.edit"), blogUpload.single("cover"), updateBlog);
router.delete("/:id", ...signedIn, requirePermission("blogs.delete"), deleteBlog);

// Public
router.get("/", listBlogs);
router.get("/:slug", optionalAuth, getBlogBySlug);

// View counting: one call per browser session per blog (see recordBlogView)
const viewLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false });
router.post("/:slug/view", viewLimiter, optionalAuth, recordBlogView);

export default router;
