/**
 * An error with an HTTP status, sent to the client as
 * { success: false, message, code }.
 */
export class AppError extends Error {
  constructor(statusCode, message, code, details) {
    super(message);
    this.statusCode = statusCode;
    if (code) this.code = code;
    if (details) this.details = details;
  }
}

/** Throws 400 if any of the fields is empty in body. */
export function requireFields(body, fields) {
  const missing = fields.filter((f) => body?.[f] === undefined || body?.[f] === null || String(body[f]).trim() === "");
  if (missing.length) {
    throw new AppError(400, `Missing required field(s): ${missing.join(", ")}`, "MISSING_FIELDS", { missing });
  }
}

/** Returns only the listed keys that are present in obj. */
export function pick(obj = {}, keys) {
  return keys.reduce((acc, k) => {
    if (obj[k] !== undefined) acc[k] = obj[k];
    return acc;
  }, {});
}
