import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import multer from "multer";
import { config } from "./config.js";
import { AppError } from "../utils/AppError.js";
import { detectImageType, safeSegment, resolveInRoot } from "./storage.js";

/*
 * Blog cover images live at
 *   UPLOAD_ROOT/blogs/<blog-title>/<blog-title>.<ext>
 * e.g. C:/vedvan-uploads/blogs/morning-yoga-by-the-pond/morning-yoga-by-the-pond.jpg
 *
 * Changes are staged so a failed database update never loses the old image:
 *   1. stageCover()   writes the new file under a temporary name (dot-file: not served)
 *   2. the blog is saved in a transaction
 *   3. commitCover()  moves it to its final name and deletes the previous image
 *      discardCover() removes the staged file instead if the save failed
 */

export const BLOGS_DIR = "blogs";

// Blog content can be long, so allow large text fields next to the cover file
export const blogUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxImageSizeMb * 1024 * 1024, files: 1, fieldSize: 10 * 1024 * 1024 },
});

const exists = (full) =>
  fs.access(full).then(
    () => true,
    () => false
  );

/** Folder for a blog: blogs/<safe title>, with -2, -3 ... if another blog already uses that folder. */
async function pickFolder(title, currentFolder) {
  const base = safeSegment(title, "blog");
  for (let i = 1; i < 1000; i++) {
    const folder = `${BLOGS_DIR}/${base}${i > 1 ? `-${i}` : ""}`;
    if (folder === currentFolder || !(await exists(resolveInRoot(folder)))) return folder;
  }
  throw new AppError(500, "Could not find a free folder name for this blog");
}

const tempName = (ext) => `.staged-${crypto.randomBytes(6).toString("hex")}${ext}`;

/**
 * Prepares the cover for a blog with this title.
 *   file         new multer file (optional: without it the current image is copied, e.g. after a title change)
 *   currentPath  the blog's current imagePath (when updating)
 * Returns { finalPath, stagedPath, mimeType } or null when nothing has to change.
 */
export async function stageCover({ title, file, currentPath }) {
  const currentFolder = currentPath ? path.posix.dirname(currentPath) : undefined;
  let buffer;
  let ext;
  let mimeType;

  if (file) {
    const type = detectImageType(file.buffer);
    if (!type) throw new AppError(400, `"${file.originalname}" is not a supported image (jpg, png, webp, gif, avif)`, "INVALID_IMAGE");
    buffer = file.buffer;
    ext = type.ext;
    mimeType = type.mime;
  } else {
    if (!currentPath) return null;
    ext = path.posix.extname(currentPath);
  }

  // Keep the current folder while it still matches the title (avoids "-2" when only the image changes)
  const wantedBase = `${BLOGS_DIR}/${safeSegment(title, "blog")}`;
  const keepFolder =
    currentFolder && (currentFolder === wantedBase || (currentFolder.startsWith(`${wantedBase}-`) && /^-\d+$/.test(currentFolder.slice(wantedBase.length))));
  const folder = keepFolder ? currentFolder : await pickFolder(title, currentFolder);
  const finalPath = `${folder}/${safeSegment(title, "blog")}${ext}`;

  if (!file && finalPath === currentPath) return null; // title change that doesn't affect the path

  const dir = resolveInRoot(folder);
  await fs.mkdir(dir, { recursive: true });
  const stagedPath = `${folder}/${tempName(ext)}`;
  if (file) await fs.writeFile(resolveInRoot(stagedPath), buffer, { flag: "wx" });
  else await fs.copyFile(resolveInRoot(currentPath), resolveInRoot(stagedPath));

  return { finalPath, stagedPath, mimeType };
}

/** Public URL for a stored path; ?v= busts browser caches when an image is replaced under the same name. */
export function coverUrl(relativePath) {
  const encoded = relativePath.split("/").map(encodeURIComponent).join("/");
  return `${config.publicUploadBaseUrl}/${encoded}?v=${Date.now().toString(36)}`;
}

/** After the database save: put the staged file in place and remove the previous image (and its empty folder). */
export async function commitCover(staged, previousPath) {
  if (!staged) return;
  await fs.rename(resolveInRoot(staged.stagedPath), resolveInRoot(staged.finalPath)); // replaces a file with the same name
  if (previousPath && previousPath !== staged.finalPath) await removeCoverFile(previousPath);
}

/** The database save failed: throw the staged file away, the old image stays untouched. */
export async function discardCover(staged) {
  if (!staged) return;
  await fs.rm(resolveInRoot(staged.stagedPath), { force: true }).catch(() => {});
  await removeFolderIfEmpty(path.posix.dirname(staged.stagedPath));
}

/** Deletes an image file and its folder when that leaves the folder empty. */
export async function removeCoverFile(relativePath) {
  if (!relativePath) return;
  await fs.rm(resolveInRoot(relativePath), { force: true });
  await removeFolderIfEmpty(path.posix.dirname(relativePath));
}

/** Deletes a blog's whole folder (used when the blog is deleted). */
export async function removeBlogFolder(relativePath) {
  if (!relativePath) return;
  const folder = path.posix.dirname(relativePath);
  if (!folder.startsWith(`${BLOGS_DIR}/`)) return; // never outside UPLOAD_ROOT/blogs
  await fs.rm(resolveInRoot(folder), { recursive: true, force: true });
}

async function removeFolderIfEmpty(folder) {
  if (!folder.startsWith(`${BLOGS_DIR}/`)) return;
  try {
    await fs.rmdir(resolveInRoot(folder)); // only succeeds when empty
  } catch {
    /* not empty or already gone */
  }
}
