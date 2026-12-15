import mongoose from "mongoose";
import {
  CareerApplication,
  CAREER_POSITIONS,
  CAREER_EXPERIENCE,
  CAREER_STATUSES,
  CAREER_STATUS_LABELS,
} from "../models/CareerApplication.Schema.js";
import { AppError } from "../utils/AppError.js";
import { sendAdminNotification } from "../lib/mailer.js";
import { cleanName, cleanPhone, cleanEmail } from "../lib/enquiryValidation.js";
import { checkResume, saveResume, deleteResume, resumeFilePath, MAX_RESUME_MB } from "../lib/resumeStorage.js";

const COVER_LETTER_MAX = 5000;
const UPDATED_BY = "fullName userName";
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function findById(id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, "Application not found", "NOT_FOUND");
  return CareerApplication.findById(id);
}

/**
 * Checks every field at once and throws one 400 with details.fields = { field: message }
 * (the careers page shows each message under its field).
 */
function validateApplication(body, file) {
  const fields = {};
  const values = {};
  for (const [key, fn] of Object.entries({ name: cleanName, phone: cleanPhone, email: cleanEmail })) {
    const r = fn(body[key]);
    if (r.error) fields[key] = r.error;
    else values[key] = r.value;
  }

  const position = String(body.position ?? "").trim();
  if (!position) fields.position = "Please choose the role you're applying for";
  else if (!CAREER_POSITIONS.includes(position)) fields.position = "Please choose a role from the list";
  else values.position = position;

  const experience = String(body.experience ?? "").trim();
  if (!experience) fields.experience = "Please choose your experience";
  else if (!CAREER_EXPERIENCE.includes(experience)) fields.experience = "Please choose your experience from the list";
  else values.experience = experience;

  const coverLetter = String(body.coverLetter ?? "").trim();
  if (coverLetter.length > COVER_LETTER_MAX) fields.coverLetter = `Cover letter can be at most ${COVER_LETTER_MAX} characters`;
  else if (coverLetter) values.coverLetter = coverLetter;

  try {
    checkResume(file);
  } catch (err) {
    fields.resume = err.details.fields.resume;
  }

  if (Object.keys(fields).length) {
    const n = Object.keys(fields).length;
    throw new AppError(400, n > 1 ? "Please correct the highlighted fields." : Object.values(fields)[0], "VALIDATION_ERROR", { fields });
  }
  return values;
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

/** GET /api/careers/options (public): the roles and experience choices the form offers. */
export function careerOptions(_req, res) {
  res.json({ success: true, positions: CAREER_POSITIONS, experience: CAREER_EXPERIENCE, maxResumeSizeMb: MAX_RESUME_MB, coverLetterMax: COVER_LETTER_MAX });
}

/**
 * POST /api/careers  (public, multipart/form-data)
 * Fields: name, phone, email, position, experience, coverLetter?, source?, website? (spam trap)
 * File:   resume (PDF, up to MAX_RESUME_SIZE_MB)
 */
export async function createApplication(req, res) {
  const body = req.body ?? {};
  if (body.website) return res.status(201).json({ success: true, message: "Thank you for applying! Our team will review your application." });

  const values = validateApplication(body, req.file);

  const resume = await saveResume(req.file, values.name);
  let application;
  try {
    application = await CareerApplication.create({
      ...values,
      resume,
      source: body.source ? String(body.source).trim().slice(0, 200) : "careers",
    });
  } catch (err) {
    await deleteResume(resume.relativePath).catch(() => {}); // don't leave an orphaned file behind
    throw err;
  }

  const lines = [
    `Role: ${application.position}`,
    `Experience: ${application.experience}`,
    `Name: ${application.name}`,
    `Phone: ${application.phone}`,
    `Email: ${application.email}`,
    `Résumé: ${resume.originalName} (${Math.round(resume.size / 1024)} KB), download it from the dashboard`,
    application.coverLetter && `\nCover letter:\n${application.coverLetter}`,
  ].filter(Boolean);
  sendAdminNotification({ subject: `New job application: ${application.position} from ${application.name}`, text: lines.join("\n") }).catch((err) =>
    console.error("Career notification email failed:", err.message)
  );

  res.status(201).json({
    success: true,
    message: `Thank you, ${application.name.split(" ")[0]}! Your application has been received. Our team will be in touch if your profile is a match.`,
    application: { id: application._id, position: application.position },
  });
}

/* ------------------------------------------------------------------ */
/* Dashboard (careers.view / careers.manage / careers.delete)          */
/* ------------------------------------------------------------------ */

/**
 * GET /api/careers?page=1&limit=20&status=NEW&position=…&search=…&sort=newest|oldest
 * Search matches name, email or phone. Also returns counts per status for the tabs.
 */
export async function listApplications(req, res) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

  const filter = {};
  if (req.query.position) {
    if (!CAREER_POSITIONS.includes(req.query.position)) throw new AppError(400, "Unknown position", "INVALID_POSITION");
    filter.position = req.query.position;
  }
  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const re = new RegExp(escapeRegex(search), "i");
    const digits = search.replace(/\D/g, "");
    filter.$or = [{ name: re }, { email: re }, ...(digits.length >= 3 ? [{ phone: new RegExp(digits) }] : [])];
  }

  const countsAgg = await CareerApplication.aggregate([{ $match: filter }, { $group: { _id: "$status", n: { $sum: 1 } } }]);
  const counts = Object.fromEntries(CAREER_STATUSES.map((s) => [s, 0]));
  for (const c of countsAgg) counts[c._id] = c.n;
  counts.all = Object.values(counts).reduce((a, b) => a + b, 0);

  if (req.query.status) {
    if (!CAREER_STATUSES.includes(req.query.status)) throw new AppError(400, "Unknown status", "INVALID_STATUS");
    filter.status = req.query.status;
  }

  const sort = req.query.sort === "oldest" ? { createdAt: 1 } : { createdAt: -1 };
  const [applications, total] = await Promise.all([
    CareerApplication.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).populate("updatedBy", UPDATED_BY).lean(),
    CareerApplication.countDocuments(filter),
  ]);

  res.json({
    success: true,
    applications,
    counts,
    positions: CAREER_POSITIONS,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit) || 1,
  });
}

/** GET /api/careers/new-count — for the dashboard navigation badge. */
export async function newApplicationCount(_req, res) {
  res.json({ success: true, count: await CareerApplication.countDocuments({ status: "NEW" }) });
}

/** GET /api/careers/:id */
export async function getApplication(req, res) {
  const application = await findById(req.params.id).populate("updatedBy", UPDATED_BY);
  if (!application) throw new AppError(404, "Application not found", "NOT_FOUND");
  res.json({ success: true, application });
}

/** GET /api/careers/:id/resume — streams the PDF (inline, or as a download with ?download=1). */
export async function downloadResume(req, res) {
  const application = await findById(req.params.id).lean();
  if (!application) throw new AppError(404, "Application not found", "NOT_FOUND");
  const file = await resumeFilePath(application.resume.relativePath);

  const safeName = `${application.name.replace(/[^\p{L}\p{N} ]/gu, "").trim().replace(/\s+/g, "-") || "applicant"}-resume.pdf`;
  const disposition = req.query.download ? "attachment" : "inline";
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `${disposition}; filename="${safeName.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  await new Promise((resolve, reject) => res.sendFile(file, (err) => (err ? reject(err) : resolve())));
}

/** PATCH /api/careers/:id  { status?, notes? } */
export async function updateApplication(req, res) {
  const body = req.body ?? {};
  const application = await findById(req.params.id);
  if (!application) throw new AppError(404, "Application not found", "NOT_FOUND");

  const update = {};
  if (body.status !== undefined) {
    if (!CAREER_STATUSES.includes(body.status)) throw new AppError(400, "Unknown status", "INVALID_STATUS");
    update.status = body.status;
  }
  if (body.notes !== undefined) update.notes = String(body.notes ?? "").trim().slice(0, 2000);
  if (!Object.keys(update).length) throw new AppError(400, "Nothing to update", "NO_CHANGES");

  application.set(update);
  application.updatedBy = req.user._id;
  await application.save();
  await application.populate("updatedBy", UPDATED_BY);
  res.json({
    success: true,
    message: update.status && body.notes === undefined ? `Marked as ${CAREER_STATUS_LABELS[update.status].toLowerCase()}` : "Application updated",
    application,
  });
}

/** DELETE /api/careers/:id — removes the record and its résumé file. */
export async function deleteApplication(req, res) {
  const application = await findById(req.params.id);
  if (!application) throw new AppError(404, "Application not found", "NOT_FOUND");
  await application.deleteOne();
  await deleteResume(application.resume?.relativePath).catch((err) => console.error("Résumé delete failed:", err.message));
  res.json({ success: true, message: `Application from ${application.name} deleted` });
}
