import { Activity } from "../models/Activity.Schema.js";
import { sendAdminNotification } from "./mailer.js";

const LABELS = {
  fullName: "Name",
  userName: "Username",
  email: "Email",
  phone: "Phone",
};

/** Compares two objects on the given fields and returns [{ field, from, to }] for the ones that changed. */
export function diffFields(before, after, fields) {
  return fields
    .filter((f) => (before[f] ?? "") !== (after[f] ?? ""))
    .map((f) => ({ field: f, from: before[f] ?? "", to: after[f] ?? "" }));
}

/**
 * Saves an activity entry (shown to admins as a notification) and, if
 * ADMIN_NOTIFY_EMAIL is set, emails it too. Never throws: a failed log
 * must not break the user's request.
 */
export async function logActivity({ user, action, changes = [], message, req, notifyAdmin = true }) {
  try {
    const snapshot = { fullName: user.fullName, userName: user.userName, email: user.email };
    const text =
      message ||
      `${snapshot.fullName} (@${snapshot.userName}) changed ${changes.map((c) => LABELS[c.field] || c.field).join(", ")}`;

    const entry = await Activity.create({
      user: user._id,
      userSnapshot: snapshot,
      action,
      changes,
      message: text,
      notifyAdmin,
      ip: req?.ip,
      userAgent: req?.get?.("user-agent"),
    });

    if (notifyAdmin) {
      const lines = changes.map((c) => `${LABELS[c.field] || c.field}: "${c.from}" → "${c.to}"`);
      sendAdminNotification({ subject: text, text: [text, "", ...lines].join("\n") }).catch((err) =>
        console.error("Admin notification email failed:", err.message)
      );
    }
    return entry;
  } catch (err) {
    console.error("Activity log failed:", err.message);
    return null;
  }
}
