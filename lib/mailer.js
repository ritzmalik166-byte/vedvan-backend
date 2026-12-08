import nodemailer from "nodemailer";
import { config } from "./config.js";

const transporter = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
    })
  : null;

if (!transporter) {
  console.warn("SMTP_HOST is not set: emails will be printed to the console instead of sent.");
}

const escapeHtml = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const layout = (title, body) => `
<div style="font-family:Arial,sans-serif;background:#f3ebdd;padding:32px 16px">
  <div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:32px;color:#02391A">
    <h2 style="margin:0 0 16px;font-weight:normal;letter-spacing:.5px">${title}</h2>
    ${body}
    <p style="margin-top:32px;font-size:12px;color:#5e6b60">Vedvan</p>
  </div>
</div>`;

export async function sendMail({ to, subject, html, text }) {
  if (!transporter) {
    console.log(`\n[mail:dev] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return;
  }
  await transporter.sendMail({ from: config.mailFrom, to, subject, html, text });
}

const OTP_COPY = {
  verify_email: {
    subject: "Verify your email for Vedvan",
    line: "Use this code to verify your email address and finish creating your account.",
  },
  change_email: {
    subject: "Confirm your new email for Vedvan",
    line: "Use this code to confirm your new email address.",
  },
};

export function sendOtpEmail({ to, name, otp, purpose }) {
  const copy = OTP_COPY[purpose] || OTP_COPY.verify_email;
  return sendMail({
    to,
    subject: copy.subject,
    text: `Hi ${name || ""},\n${copy.line}\n\nYour code: ${otp}\nIt expires in ${config.otpExpiryMinutes} minutes.\n\nIf you did not request this, ignore this email.`,
    html: layout(
      copy.subject,
      `<p>Hi ${escapeHtml(name || "")},</p>
       <p>${copy.line}</p>
       <p style="font-size:32px;letter-spacing:8px;font-weight:bold;margin:24px 0">${otp}</p>
       <p style="color:#5e6b60">This code expires in ${config.otpExpiryMinutes} minutes. If you did not request it, you can ignore this email.</p>`
    ),
  });
}

export function sendApprovalEmail({ to, name }) {
  const url = `${config.clientUrl}/login.html`;
  return sendMail({
    to,
    subject: "Your Vedvan account has been approved",
    text: `Hi ${name},\nAn admin has approved your account. You can now log in: ${url}`,
    html: layout(
      "Your account is approved",
      `<p>Hi ${escapeHtml(name)},</p>
       <p>An admin has approved your account. You now have access to the dashboard.</p>
       <p><a href="${url}" style="display:inline-block;background:#02391A;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none">Log in</a></p>`
    ),
  });
}

export function sendEmailChangedNotice({ to, name, newEmail }) {
  return sendMail({
    to,
    subject: "Your Vedvan email address was changed",
    text: `Hi ${name},\nThe email on your Vedvan account was changed to ${newEmail}. If this wasn't you, contact the admin immediately.`,
    html: layout(
      "Email address changed",
      `<p>Hi ${escapeHtml(name)},</p>
       <p>The email on your Vedvan account was changed to <b>${escapeHtml(newEmail)}</b>.</p>
       <p>If this wasn't you, contact the admin immediately.</p>`
    ),
  });
}

export function sendAdminNotification({ subject, text }) {
  if (!config.adminNotifyEmail) return Promise.resolve();
  return sendMail({
    to: config.adminNotifyEmail,
    subject: `[Vedvan admin] ${subject}`,
    text,
    html: layout(escapeHtml(subject), `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`),
  });
}
