/**
 * Validation for enquiry fields. The website (js/enquiry.js) applies the same rules,
 * so visitors see these messages before anything is sent.
 */
import { AppError } from "../utils/AppError.js";

export const NAME_RE = /^[\p{L}]+(?: [\p{L}]+)*$/u; // letters and single spaces only
export const MOBILE_RE = /^[6-9]\d{9}$/; // Indian mobile, after removing +91 / 0
export const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS_AHEAD = 365;

/** "YYYY-MM-DD" for today in India, where visits take place */
function todayIST() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function cleanName(v) {
  const name = String(v ?? "").trim().replace(/\s+/g, " ");
  if (!name) return { error: "Please enter your name" };
  if (!NAME_RE.test(name)) return { error: "Name can only contain letters and spaces" };
  if (name.replace(/ /g, "").length < 3) return { error: "Name must be at least 3 letters" };
  if (name.length > 60) return { error: "Name can be at most 60 characters" };
  return { value: name };
}

/** Accepts 98765 43210, +91 98765-43210, 091…; stores "+919876543210". */
export function cleanPhone(v) {
  const raw = String(v ?? "").trim();
  if (!raw) return { error: "Please enter your mobile number" };
  if (/[^\d\s+()-]/.test(raw)) return { error: "Mobile number can only contain digits" };
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (!MOBILE_RE.test(digits)) return { error: "Please enter a valid 10-digit mobile number" };
  return { value: "+91" + digits };
}

export function cleanEmail(v) {
  const email = String(v ?? "").trim().toLowerCase();
  if (!email) return { error: "Please enter your email" };
  if (email.length > 254 || !EMAIL_RE.test(email) || email.includes("..")) return { error: "Please enter a valid email address" };
  return { value: email };
}

/** "YYYY-MM-DD", a real calendar date, from today up to a year ahead. */
export function cleanDate(v) {
  const s = String(v ?? "").trim();
  if (!s) return { error: "Please choose a preferred date" };
  if (!DATE_RE.test(s)) return { error: "Please choose a valid date" };
  const d = new Date(s + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return { error: "Please choose a valid date" };
  const today = todayIST();
  if (s < today) return { error: "Please choose a date from today onwards" };
  const max = new Date(today + "T00:00:00Z");
  max.setUTCDate(max.getUTCDate() + MAX_DAYS_AHEAD);
  if (d > max) return { error: "Please choose a date within the next 12 months" };
  return { value: d };
}

/**
 * Validates the contact fields present in `body`. With `partial`, missing fields are skipped (PATCH).
 * Throws one 400 with every problem in details.fields, e.g. { phone: "Please enter…" }.
 */
export function validateEnquiry(body, { needsDate, partial = false } = {}) {
  const checks = { name: cleanName, phone: cleanPhone, email: cleanEmail };
  if (needsDate) checks.preferredDate = cleanDate;

  const values = {};
  const fields = {};
  for (const [key, fn] of Object.entries(checks)) {
    if (partial && body[key] === undefined) continue;
    const r = fn(body[key]);
    if (r.error) fields[key] = r.error;
    else values[key] = r.value;
  }
  if (Object.keys(fields).length) {
    throw new AppError(400, Object.values(fields)[0], "VALIDATION_ERROR", { fields });
  }
  return values;
}
