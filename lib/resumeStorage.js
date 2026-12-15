import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import multer from "multer";
import { config } from "./config.js";
import { AppError } from "../utils/AppError.js";
import { safeSegment } from "./storage.js";

/*
 * Résumés (PDF only) are saved at RESUME_ROOT/<yyyy-mm>/<random>-<name>.pdf.
 * RESUME_ROOT must NOT be inside UPLOAD_ROOT, which is served publicly at /uploads:
 * résumés hold personal data and are only downloaded through the authenticated API.
 */

export const MAX_RESUME_MB = config.maxResumeSizeMb;

// Kept in memory first, checked, then written by saveResume()
const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESUME_MB * 1024 * 1024, files: 1, fields: 20, fieldSize: 64 * 1024 },
});

/** Express middleware: parses multipart/form-data with one "resume" file, with friendly errors. */
export function resumeUpload(req, res, next) {
  parser.single("resume")(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const messages = {
        LIMIT_FILE_SIZE: `Your résumé is too large. Please upload a PDF under ${MAX_RESUME_MB} MB.`,
        LIMIT_FILE_COUNT: "Please upload only one file.",
        LIMIT_UNEXPECTED_FILE: "Please upload your résumé in the résumé field.",
        LIMIT_FIELD_VALUE: "One of the fields is too long.",
      };
      const fields = err.code === "LIMIT_FILE_SIZE" || err.code === "LIMIT_UNEXPECTED_FILE" ? { resume: messages[err.code] } : undefined;
      return next(new AppError(err.code === "LIMIT_FILE_SIZE" ? 413 : 400, messages[err.code] || err.message, err.code, fields && { fields }));
    }
    next(err);
  });
}

/** True when the bytes are a PDF ("%PDF-" header). Never trust the browser's file type. */
export function isPdf(buffer) {
  return !!buffer && buffer.length > 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

/** Throws a 400 with details.fields.resume if the file is missing or not a real PDF. */
export function checkResume(file) {
  const fail = (msg) => new AppError(400, msg, "VALIDATION_ERROR", { fields: { resume: msg } });
  if (!file || !file.buffer?.length) throw fail("Please upload your résumé (PDF)");
  if (path.extname(file.originalname || "").toLowerCase() !== ".pdf" || !isPdf(file.buffer)) {
    throw fail("Your résumé must be a PDF file");
  }
}

function resolveInResumeRoot(relativePath) {
  const full = path.resolve(config.resumeRoot, relativePath);
  if (!full.startsWith(config.resumeRoot + path.sep)) throw new AppError(400, "Invalid file path", "INVALID_PATH");
  return full;
}

/** Writes the PDF and returns { relativePath, originalName, size, mimeType }. */
export async function saveResume(file, applicantName) {
  const month = new Date().toISOString().slice(0, 7);
  const base = safeSegment(applicantName, "resume").slice(0, 40);
  const fileName = `${crypto.randomBytes(8).toString("hex")}-${base}.pdf`;
  const dir = resolveInResumeRoot(month);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, fileName), file.buffer, { flag: "wx" });
  return {
    relativePath: `${month}/${fileName}`,
    originalName: String(file.originalname || "resume.pdf").slice(0, 200),
    size: file.size,
    mimeType: "application/pdf",
  };
}

/** Absolute path of a stored résumé (throws 404 if the file is gone). */
export async function resumeFilePath(relativePath) {
  const full = resolveInResumeRoot(relativePath);
  try {
    await fs.access(full);
  } catch {
    throw new AppError(404, "The résumé file could not be found on the server", "FILE_NOT_FOUND");
  }
  return full;
}

/** Deletes a stored résumé; ignores files that are already gone. */
export async function deleteResume(relativePath) {
  if (!relativePath) return;
  try {
    await fs.unlink(resolveInResumeRoot(relativePath));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}
