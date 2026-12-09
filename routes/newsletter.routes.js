import { Router } from "express";
import rateLimit from "express-rate-limit";
import { subscribe } from "../controllers/newsletter.controller.js";

const router = Router();

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  skipFailedRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many requests, please try again later", code: "RATE_LIMITED" },
});

// Public
router.post("/", limiter, subscribe);

export default router;
