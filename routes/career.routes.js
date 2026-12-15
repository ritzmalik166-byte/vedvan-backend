import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect, requireApproved, requirePermission } from "../middleware/auth.js";
import { resumeUpload } from "../lib/resumeStorage.js";
import {
  careerOptions,
  createApplication,
  listApplications,
  newApplicationCount,
  getApplication,
  downloadResume,
  updateApplication,
  deleteApplication,
} from "../controllers/career.controller.js";

const router = Router();
const signedIn = [protect, requireApproved];

// Public form: limit how often one visitor can apply. Rejected forms (e.g. a wrong file type) don't count.
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  skipFailedRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many applications from your network. Please try again in an hour or email us your résumé.", code: "RATE_LIMITED" },
});

// Public
router.get("/options", careerOptions);
router.post("/", limiter, resumeUpload, createApplication);

// Dashboard: every route checks the user's permission first (admins always pass)
router.get("/", ...signedIn, requirePermission("careers.view"), listApplications);
router.get("/new-count", ...signedIn, requirePermission("careers.view"), newApplicationCount);
router.get("/:id", ...signedIn, requirePermission("careers.view"), getApplication);
router.get("/:id/resume", ...signedIn, requirePermission("careers.view"), downloadResume);
router.patch("/:id", ...signedIn, requirePermission("careers.manage"), updateApplication);
router.delete("/:id", ...signedIn, requirePermission("careers.delete"), deleteApplication);

export default router;
