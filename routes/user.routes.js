import { Router } from "express";
import {
  updateMe,
  requestEmailChange,
  verifyEmailChange,
  changePassword,
  uploadAvatar,
  deleteAvatar,
  deleteMe,
} from "../controllers/user.controller.js";
import { protect, requireApproved } from "../middleware/auth.js";
import { upload } from "../lib/storage.js";

const router = Router();

// Logged in + approved by admin
router.use(protect, requireApproved);

router.patch("/me", updateMe); // name, username, phone, bio
router.post("/me/email", requestEmailChange); // sends OTP to the new email
router.post("/me/email/verify", verifyEmailChange); // confirms it
router.patch("/me/password", changePassword);
router.put("/me/avatar", upload.single("image"), uploadAvatar);
router.delete("/me/avatar", deleteAvatar);
router.delete("/me", deleteMe);

export default router;
