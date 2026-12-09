import { Subscriber } from "../models/Subscriber.Schema.js";
import { AppError } from "../utils/AppError.js";
import { cleanEmail } from "../lib/enquiryValidation.js";

/**
 * POST /api/newsletter   { email, source? }
 * Adds the email (or re-subscribes it). Answers the same way whether or not the email was already on the list,
 * so the form can't be used to check who has subscribed.
 */
export async function subscribe(req, res) {
  const body = req.body ?? {};
  if (body.website) return res.status(201).json({ success: true, message: "Thank you for subscribing" }); // honeypot
  const email = cleanEmail(body.email);
  if (email.error) throw new AppError(400, email.error, "INVALID_EMAIL");
  const source = String(body.source || "blog").trim().slice(0, 40);

  await Subscriber.updateOne(
    { email: email.value },
    { $set: { subscribed: true }, $setOnInsert: { email: email.value, source } },
    { upsert: true }
  );
  res.status(201).json({ success: true, message: "Thank you for subscribing" });
}
