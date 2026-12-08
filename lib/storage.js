import fs from "fs/promises";
import path from "path";
import multer from "multer";
import { config } from "./config.js";
import { AppError } from "../utils/AppError.js";

/*
 * Images are saved at  UPLOAD_ROOT/<username>/<file-name>.<ext>
 * e.g. C:/vedvan-uploads/rahul.sharma/living-room.jpg
 */

// Files are kept in memory first, checked, then written to disk by saveImage().
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxImageSizeMb * 1024 * 1024, files: 10 },
});

// Detect the real type from the file's first bytes (don't trust the browser's mimetype)
const SIGNATURES = [
  { mime: "image/jpeg", ext: ".jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: ".png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/gif", ext: ".gif", test: (b) => b.subarray(0, 4).toString("ascii") === "GIF8" },
  { mime: "image/webp", ext: ".webp", test: (b) => b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP" },
  { mime: "image/avif", ext: ".avif", test: (b) => ["ftypavif", "ftypavis"].includes(b.subarray(4, 12).toString("ascii")) },
];

export function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  return SIGNATURES.find((s) => s.test(buffer)) || null;
}

/** Make a string safe to use as one folder / file name. */
export function safeSegment(value, fallback = "file") {
  const s = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80);
  return s || fallback;
}

/** Absolute path inside UPLOAD_ROOT; refuses anything that escapes it. */
export function resolveInRoot(relativePath) {
  const full = path.resolve(config.uploadRoot, relativePath);
  if (full !== config.uploadRoot && !full.startsWith(config.uploadRoot + path.sep)) {
    throw new AppError(400, "Invalid file path", "INVALID_PATH");
  }
  return full;
}

/**
 * Writes the file to UPLOAD_ROOT/<folder>/<name><ext>, adding -1, -2 ... if the name is taken.
 * Returns { folder, fileName, relativePath }.
 */
async function writeUnique(folder, baseName, ext, buffer) {
  const dir = resolveInRoot(folder);
  await fs.mkdir(dir, { recursive: true });

  for (let i = 0; i < 1000; i++) {
    const fileName = `${baseName}${i ? `-${i}` : ""}${ext}`;
    try {
      await fs.writeFile(path.join(dir, fileName), buffer, { flag: "wx" }); // fails if it exists
      return { folder, fileName, relativePath: `${folder}/${fileName}` };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  throw new AppError(500, "Could not find a free file name");
}

/**
 * Validates and saves an uploaded multer file for a user.
 * fileName (optional) overrides the original name; the extension always matches the real type.
 */
export async function saveImage(file, userName, fileName) {
  const type = detectImageType(file.buffer);
  if (!type) {
    throw new AppError(400, `"${file.originalname}" is not a supported image (jpg, png, webp, gif, avif)`, "INVALID_IMAGE");
  }
  const folder = safeSegment(userName, "user");
  const base = safeSegment(path.parse(fileName || file.originalname).name, "image");
  const saved = await writeUnique(folder, base, type.ext, file.buffer);
  return { ...saved, mimeType: type.mime, size: file.size, originalName: file.originalname };
}

/** Renames a stored file inside its folder. Returns the new { fileName, relativePath }. */
export async function renameImage(relativePath, newName) {
  const { dir, ext } = path.posix.parse(relativePath);
  const base = safeSegment(path.parse(newName).name, "image");
  const from = resolveInRoot(relativePath);
  const destDir = resolveInRoot(dir);

  for (let i = 0; i < 1000; i++) {
    const fileName = `${base}${i ? `-${i}` : ""}${ext}`;
    if (`${dir}/${fileName}` === relativePath) return { fileName, relativePath };
    const to = path.join(destDir, fileName);
    try {
      await fs.access(to);
      continue; // taken
    } catch {
      await fs.rename(from, to);
      return { fileName, relativePath: `${dir}/${fileName}` };
    }
  }
  throw new AppError(500, "Could not find a free file name");
}

/** Deletes a stored file; ignores files that are already gone. */
export async function deleteImageFile(relativePath) {
  try {
    await fs.unlink(resolveInRoot(relativePath));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}
