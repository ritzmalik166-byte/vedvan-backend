import { Schema, model } from "mongoose";

/** Newsletter sign-ups from the blog page ("Letters From Vedvan"). */
const SubscriberSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    source: { type: String, trim: true, maxlength: 40, default: "blog" },
    subscribed: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Subscriber = model("Subscriber", SubscriberSchema);
