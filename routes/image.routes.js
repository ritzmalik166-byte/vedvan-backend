import { Router } from "express";
import { protect, requireApproved } from "../middleware/auth.js";
import { upload } from "../lib/storage.js";
import { uploadImages, listImages, getImage, updateImage, deleteImage } from "../controllers/image.controller.js";

const router = Router();

// Logged in + approved. Users manage their own images; admins manage everyone's.
// To limit uploads to certain users, add requirePermission("images.manage") here.
router.use(protect, requireApproved);

router.post("/", upload.array("images", 10), uploadImages);
router.get("/", listImages);
router.get("/:id", getImage);
router.patch("/:id", upload.single("image"), updateImage);
router.delete("/:id", deleteImage);

export default router;
