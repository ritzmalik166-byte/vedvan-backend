import { Router } from "express";
import rateLimit from "express-rate-limit";
import { protect, requireApproved, requirePermission } from "../middleware/auth.js";
import {
  createEnquiry,
  listEnquiries,
  newEnquiryCount,
  getEnquiry,
  updateEnquiry,
  deleteEnquiry,
} from "../controllers/enquiry.controller.js";

const router = Router();
const signedIn = [protect, requireApproved];

// Public form: limit how often one visitor can submit. Rejected forms (e.g. a typo in the phone) don't count.
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  skipFailedRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many requests, please try again later or call us directly", code: "RATE_LIMITED" },
});

// Public
router.post("/", limiter, createEnquiry);

// Dashboard: every route checks the user's permission first (admins always pass)
router.get("/", ...signedIn, requirePermission("enquiries.view"), listEnquiries);
router.get("/new-count", ...signedIn, requirePermission("enquiries.view"), newEnquiryCount);
router.get("/:id", ...signedIn, requirePermission("enquiries.view"), getEnquiry);
router.patch("/:id", ...signedIn, requirePermission("enquiries.manage"), updateEnquiry);
router.delete("/:id", ...signedIn, requirePermission("enquiries.delete"), deleteEnquiry);

export default router;
