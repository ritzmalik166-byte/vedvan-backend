import mongoose from "mongoose";
import { Enquiry, ENQUIRY_TYPES, ENQUIRY_STATUSES, ENQUIRY_TYPE_LABELS as TYPE_LABELS } from "../models/Enquiry.Schema.js";
import { AppError, requireFields } from "../utils/AppError.js";
import { sendAdminNotification } from "../lib/mailer.js";
import { validateEnquiry } from "../lib/enquiryValidation.js";

// The website sends "site-visit" / "private-presentation" / "brochure"
const toType = (v) => String(v || "").trim().toUpperCase().replace(/-/g, "_");
const needsDate = (type) => type !== "BROCHURE";
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const UPDATED_BY = "fullName userName";

function findById(id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, "Enquiry not found", "NOT_FOUND");
  return Enquiry.findById(id);
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

/**
 * POST /api/enquiries  (public)
 * { enquiryType, name, phone, email, preferredDate (YYYY-MM-DD, not for brochure), message?, source?, website? }
 * "website" is a hidden field real visitors leave empty (spam trap).
 */
export async function createEnquiry(req, res) {
  const body = req.body ?? {};
  if (body.website) return res.status(201).json({ success: true, message: "Thank you! Our team will be in touch soon." }); // bot: pretend it worked

  requireFields(body, ["enquiryType"]);
  const enquiryType = toType(body.enquiryType);
  if (!ENQUIRY_TYPES.includes(enquiryType)) throw new AppError(400, "Please choose what you'd like to request", "INVALID_TYPE");

  const values = validateEnquiry(body, { needsDate: needsDate(enquiryType) });
  const enquiry = await Enquiry.create({
    enquiryType,
    ...values,
    message: body.message ? String(body.message).trim().slice(0, 1000) : undefined,
    source: body.source ? String(body.source).trim().slice(0, 200) : "website",
  });

  const lines = [
    `Type: ${TYPE_LABELS[enquiryType]}`,
    `Name: ${enquiry.name}`,
    `Phone: ${enquiry.phone}`,
    `Email: ${enquiry.email}`,
    enquiry.preferredDate && `Preferred date: ${enquiry.preferredDate.toDateString()}`,
    enquiry.message && `Message: ${enquiry.message}`,
    `From: ${enquiry.source}`,
  ].filter(Boolean);
  sendAdminNotification({ subject: `New enquiry: ${TYPE_LABELS[enquiryType]} from ${enquiry.name}`, text: lines.join("\n") }).catch((err) =>
    console.error("Enquiry notification email failed:", err.message)
  );

  res.status(201).json({
    success: true,
    message: enquiryType === "BROCHURE" ? "Thank you! Your brochure download has started." : "Thank you! Our team will be in touch soon.",
    enquiry: { id: enquiry._id, enquiryType },
  });
}

/* ------------------------------------------------------------------ */
/* Dashboard (enquiries.view / enquiries.manage / enquiries.delete)    */
/* ------------------------------------------------------------------ */

/**
 * GET /api/enquiries?page=1&limit=20&status=NEW_ENQUIRY&type=SITE_VISIT&search=…&sort=newest|oldest
 * Search matches name, email or phone. Also returns counts per status for the tabs.
 */
export async function listEnquiries(req, res) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

  const filter = {};
  if (req.query.type) {
    const type = toType(req.query.type);
    if (!ENQUIRY_TYPES.includes(type)) throw new AppError(400, "Unknown enquiry type", "INVALID_TYPE");
    filter.enquiryType = type;
  }
  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const re = new RegExp(escapeRegex(search), "i");
    const digits = search.replace(/\D/g, "");
    filter.$or = [{ name: re }, { email: re }, ...(digits.length >= 3 ? [{ phone: new RegExp(digits) }] : [])];
  }

  // Counts per status share the type/search filter, so the tabs always add up
  const countsAgg = await Enquiry.aggregate([{ $match: filter }, { $group: { _id: "$status", n: { $sum: 1 } } }]);
  const counts = Object.fromEntries(ENQUIRY_STATUSES.map((s) => [s, 0]));
  for (const c of countsAgg) counts[c._id] = c.n;
  counts.all = Object.values(counts).reduce((a, b) => a + b, 0);

  if (req.query.status) {
    if (!ENQUIRY_STATUSES.includes(req.query.status)) throw new AppError(400, "Unknown status", "INVALID_STATUS");
    filter.status = req.query.status;
  }

  const sort = req.query.sort === "oldest" ? { createdAt: 1 } : { createdAt: -1 };
  const [enquiries, total] = await Promise.all([
    Enquiry.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).populate("updatedBy", UPDATED_BY).lean(),
    Enquiry.countDocuments(filter),
  ]);

  res.json({ success: true, enquiries, counts, total, page, limit, pages: Math.ceil(total / limit) || 1 });
}

/** GET /api/enquiries/new-count — for the dashboard navigation badge. */
export async function newEnquiryCount(_req, res) {
  res.json({ success: true, count: await Enquiry.countDocuments({ status: "NEW_ENQUIRY" }) });
}

/** GET /api/enquiries/:id */
export async function getEnquiry(req, res) {
  const enquiry = await findById(req.params.id).populate("updatedBy", UPDATED_BY);
  if (!enquiry) throw new AppError(404, "Enquiry not found", "NOT_FOUND");
  res.json({ success: true, enquiry });
}

/**
 * PATCH /api/enquiries/:id
 * { status?, notes?, enquiryType?, name?, phone?, email?, preferredDate? } — contact fields use the website's rules.
 */
export async function updateEnquiry(req, res) {
  const body = req.body ?? {};
  const enquiry = await findById(req.params.id);
  if (!enquiry) throw new AppError(404, "Enquiry not found", "NOT_FOUND");

  const update = {};
  if (body.enquiryType !== undefined) {
    const type = toType(body.enquiryType);
    if (!ENQUIRY_TYPES.includes(type)) throw new AppError(400, "Unknown enquiry type", "INVALID_TYPE");
    update.enquiryType = type;
  }
  if (body.status !== undefined) {
    if (!ENQUIRY_STATUSES.includes(body.status)) throw new AppError(400, "Unknown status", "INVALID_STATUS");
    update.status = body.status;
  }
  if (body.notes !== undefined) update.notes = String(body.notes ?? "").trim().slice(0, 2000);

  const type = update.enquiryType || enquiry.enquiryType;
  // A date is only checked when it is sent, or when the type changes to one that needs it and none is stored
  const dateNeeded = needsDate(type) && (body.preferredDate !== undefined || !enquiry.preferredDate);
  if (dateNeeded && body.preferredDate === undefined) body.preferredDate = "";
  Object.assign(update, validateEnquiry(body, { needsDate: dateNeeded, partial: true }));
  if (!needsDate(type)) update.preferredDate = undefined;

  if (!Object.keys(update).length) throw new AppError(400, "Nothing to update", "NO_CHANGES");

  enquiry.set(update);
  enquiry.updatedBy = req.user._id;
  await enquiry.save();
  await enquiry.populate("updatedBy", UPDATED_BY);
  res.json({ success: true, message: "Enquiry updated", enquiry });
}

/** DELETE /api/enquiries/:id */
export async function deleteEnquiry(req, res) {
  const enquiry = await findById(req.params.id);
  if (!enquiry) throw new AppError(404, "Enquiry not found", "NOT_FOUND");
  await enquiry.deleteOne();
  res.json({ success: true, message: `Enquiry from ${enquiry.name} deleted` });
}
