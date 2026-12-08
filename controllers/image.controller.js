import { Image, IMAGE_CATEGORIES } from "../models/Image.Schema.js";
import { User } from "../models/User.Schema.js";
import { AppError, pick } from "../utils/AppError.js";
import { saveImage, renameImage, deleteImageFile } from "../lib/storage.js";
import { pageParams } from "./admin.controller.js";

const isAdmin = (req) => req.user.role === "admin";

/** Loads an image the current user may manage (own images; admins: all). */
async function findOwnedImage(req) {
  const image = await Image.findById(req.params.id);
  if (!image || (!isAdmin(req) && !image.owner.equals(req.user._id))) {
    throw new AppError(404, "Image not found", "NOT_FOUND");
  }
  return image;
}

function checkCategory(category) {
  if (category !== undefined && !IMAGE_CATEGORIES.includes(category)) {
    throw new AppError(400, `category must be one of: ${IMAGE_CATEGORIES.join(", ")}`, "INVALID_CATEGORY");
  }
}

/**
 * POST /api/images   multipart: images (1-10 files), alt?, category?
 * Saved as UPLOAD_ROOT/<your username>/<original file name>.<ext>
 */
export async function uploadImages(req, res) {
  const files = req.files || [];
  if (!files.length) throw new AppError(400, 'Please attach one or more images in the "images" field', "NO_FILE");
  const { alt = "", category = "general" } = req.body ?? {};
  checkCategory(category);

  const images = [];
  for (const file of files) {
    const saved = await saveImage(file, req.user.userName);
    images.push(await Image.create({ ...saved, owner: req.user._id, alt, category }));
  }
  res.status(201).json({ success: true, message: `${images.length} image(s) uploaded`, images });
}

/** GET /api/images?category=&search=&owner=<userId, admin only>&page=&limit= */
export async function listImages(req, res) {
  const filter = {};
  if (isAdmin(req)) {
    if (req.query.owner) filter.owner = req.query.owner;
  } else {
    filter.owner = req.user._id;
  }
  if (req.query.category) {
    checkCategory(req.query.category);
    filter.category = req.query.category;
  }
  if (req.query.search) {
    const re = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ fileName: re }, { alt: re }, { originalName: re }];
  }

  const { page, limit, skip } = pageParams(req.query);
  const [images, total] = await Promise.all([
    Image.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate("owner", "fullName userName"),
    Image.countDocuments(filter),
  ]);
  res.json({ success: true, images, total, page, pages: Math.ceil(total / limit) || 1 });
}

/** GET /api/images/:id */
export async function getImage(req, res) {
  const image = await findOwnedImage(req);
  res.json({ success: true, image });
}

/**
 * PATCH /api/images/:id   multipart or JSON: image? (replace file), fileName? (rename), alt?, category?
 */
export async function updateImage(req, res) {
  const image = await findOwnedImage(req);
  const body = req.body ?? {};
  checkCategory(body.category);
  const oldPath = image.relativePath;

  if (req.file) {
    // Replace the file, keeping it in the owner's folder; optional new name
    const saved = await saveImage(req.file, image.folder, body.fileName || image.fileName);
    Object.assign(image, saved);
  } else if (body.fileName) {
    Object.assign(image, await renameImage(image.relativePath, body.fileName));
  }

  Object.assign(image, pick(body, ["alt", "category"]));
  await image.save();

  if (req.file && oldPath !== image.relativePath) {
    await deleteImageFile(oldPath);
    // The new file got "-1" because the old one still existed; now that it's gone, take the clean name
    const wanted = body.fileName || oldPath.split("/").pop();
    Object.assign(image, await renameImage(image.relativePath, wanted));
    await image.save();
  }

  // Keep the profile picture URL in sync if this image is someone's avatar
  if (oldPath !== image.relativePath) {
    await User.updateMany({ userProfileImageId: image._id }, { userProfileImage: image.url });
  }

  res.json({ success: true, message: "Image updated", image });
}

/** DELETE /api/images/:id */
export async function deleteImage(req, res) {
  const image = await findOwnedImage(req);
  await deleteImageFile(image.relativePath);
  await image.deleteOne();
  await User.updateMany({ userProfileImageId: image._id }, { $unset: { userProfileImageId: 1 }, userProfileImage: "" });
  res.json({ success: true, message: "Image deleted" });
}
