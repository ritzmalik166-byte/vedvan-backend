import "dotenv/config";
import path from "path";

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const port = num(process.env.PORT, 5000);

export const config = {
  env: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  port,

  clientUrls: (process.env.CLIENT_URLS || "http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  clientUrl: process.env.CLIENT_URL || "http://localhost:3000",

  mongoUri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/vedvan",

  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  bcryptRounds: num(process.env.BCRYPT_SALT_ROUNDS, 10),

  otpExpiryMinutes: num(process.env.OTP_EXPIRY_MINUTES, 10),
  otpResendSeconds: num(process.env.OTP_RESEND_SECONDS, 60),
  otpMaxAttempts: num(process.env.OTP_MAX_ATTEMPTS, 5),

  smtp: {
    host: process.env.SMTP_HOST,
    port: num(process.env.SMTP_PORT, 465),
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
  mailFrom: process.env.MAIL_FROM || "Vedvan <no-reply@vedvan.in>",
  adminNotifyEmail: process.env.ADMIN_NOTIFY_EMAIL || "",

  uploadRoot: path.resolve(process.env.UPLOAD_ROOT || "C:/vedvan-uploads"),
  publicUploadBaseUrl: (
    process.env.PUBLIC_UPLOAD_BASE_URL ||
    // Render sets RENDER_EXTERNAL_URL (e.g. https://vedvan-api.onrender.com) automatically.
    (process.env.RENDER_EXTERNAL_URL
      ? `${process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, "")}/uploads`
      : `http://localhost:${port}/uploads`)
  ).replace(/\/+$/, ""),
  maxImageSizeMb: num(process.env.MAX_IMAGE_SIZE_MB, 5),

  // Careers: résumés are private, so they live outside UPLOAD_ROOT (next to it by default)
  resumeRoot: path.resolve(
    process.env.RESUME_ROOT || path.join(path.dirname(path.resolve(process.env.UPLOAD_ROOT || "C:/vedvan-uploads")), "vedvan-resumes")
  ),
  maxResumeSizeMb: num(process.env.MAX_RESUME_SIZE_MB, 5),
};

if (config.resumeRoot === config.uploadRoot || config.resumeRoot.startsWith(config.uploadRoot + path.sep)) {
  throw new Error("RESUME_ROOT must not be inside UPLOAD_ROOT: files there are public, résumés are not.");
}

if (!config.jwtSecret) {
  throw new Error("JWT_SECRET is missing. Copy .env.example to .env and set it.");
}
