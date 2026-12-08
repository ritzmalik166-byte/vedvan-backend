import { Schema, model } from "mongoose";

export const ENQUIRY_TYPES = ["SITE_VISIT", "PRIVATE_PRESENTATION", "BROCHURE"];
export const ENQUIRY_STATUSES = ["NEW_ENQUIRY", "PENDING", "RECEIVED"];
export const ENQUIRY_TYPE_LABELS = { SITE_VISIT: "Site visit", PRIVATE_PRESENTATION: "Private presentation", BROCHURE: "Brochure" };

const EnquirySchema = new Schema(
  {
    enquiryType: {
      type: String,
      enum: ENQUIRY_TYPES,
      required: [true, "Enquiry type is required"],
      index: true,
    },
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [3, "Name must be at least 3 letters"],
      maxlength: [60, "Name can be at most 60 characters"],
      match: [/^[\p{L}]+(?: [\p{L}]+)*$/u, "Name can only contain letters and spaces"],
    },
    phone: {
      type: String,
      required: [true, "Phone number is required"],
      trim: true,
      match: [/^\+91[6-9]\d{9}$/, "Please enter a valid 10-digit mobile number"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      trim: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, "Please enter a valid email"],
    },
    preferredDate: {
      type: Date,
    },
    message: { type: String, trim: true, maxlength: 1000 },
    // Where the enquiry came from, e.g. "home" or "blog:<slug>"
    source: { type: String, trim: true, maxlength: 200, default: "website" },
    status: {
      type: String,
      enum: ENQUIRY_STATUSES,
      default: "NEW_ENQUIRY",
      index: true,
    },
    // Internal note from the team (not shown to the visitor)
    notes: { type: String, trim: true, maxlength: 2000 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

EnquirySchema.index({ createdAt: -1 });

export const Enquiry = model("Enquiry", EnquirySchema);
