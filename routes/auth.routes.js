import { Router } from "express";
import rateLimit from "express-rate-limit";
import { register, verifyEmail, resendOtp, login, getMe, logout } from "../controllers/auth.controller.js";
import { protect } from "../middleware/auth.js";

const router = Router();

// Slow down password guessing and OTP spam
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many attempts, please try again in a few minutes", code: "RATE_LIMITED" },
});

router.post("/register", limiter, register);
router.post("/verify-email", limiter, verifyEmail);
router.post("/resend-otp", limiter, resendOtp);
router.post("/login", limiter, login);
router.get("/me", protect, getMe);
router.post("/logout", protect, logout);

export default router;
