import multer from "multer";
import { config } from "../lib/config.js";

export function notFound(req, res) {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}`, code: "NOT_FOUND" });
}

const FIELD_LABELS = { userName: "Username", email: "Email", key: "Permission key", relativePath: "File", blogSlug: "Blog URL (slug)" };

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  let status = err.statusCode || err.status || 500;
  let message = err.message || "Something went wrong";
  let code = typeof err.code === "string" ? err.code : undefined;
  let details = err.details;

  if (err.name === "ValidationError") {
    status = 400;
    code = "VALIDATION_ERROR";
    details = Object.fromEntries(Object.entries(err.errors).map(([k, e]) => [k, e.message]));
    message = Object.values(details).join(". ");
  } else if (err.code === 11000) {
    status = 409;
    code = "DUPLICATE";
    const field = Object.keys(err.keyValue || err.keyPattern || {})[0];
    message = `${FIELD_LABELS[field] || field || "Value"} is already taken`;
    details = { field };
  } else if (err.name === "CastError") {
    status = 400;
    code = "INVALID_ID";
    message = `Invalid ${err.path}`;
  } else if (err instanceof multer.MulterError) {
    status = 400;
    code = err.code;
    message =
      err.code === "LIMIT_FILE_SIZE"
        ? `Image is too large (max ${config.maxImageSizeMb} MB)`
        : err.code === "LIMIT_UNEXPECTED_FILE"
          ? `Unexpected file field "${err.field}"`
          : err.message;
  } else if (err.type === "entity.parse.failed") {
    status = 400;
    code = "INVALID_JSON";
    message = "Request body is not valid JSON";
  }

  if (status >= 500) {
    console.error(err);
    if (config.isProd) message = "Something went wrong";
  }

  res.status(status).json({ success: false, message, ...(code && { code }), ...(details && { details }) });
}
