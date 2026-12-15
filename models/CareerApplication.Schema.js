import { Schema, model } from "mongoose";

/** Roles a visitor can apply for from careers.html (keep in sync with the <select> there). */
export const CAREER_POSITIONS = [
  "Sales & Relationship Management",
  "Marketing & Communications",
  "Wellness & Hospitality",
  "Architecture & Design",
  "Project Management & Engineering",
  "Finance & Administration",
  "Customer Experience",
  "Other",
];
export const CAREER_EXPERIENCE = ["Fresher", "0-2 years", "2-5 years", "5-10 years", "10+ years"];
export const CAREER_STATUSES = ["NEW", "REVIEWING", "SHORTLISTED", "REJECTED", "HIRED"];
export const CAREER_STATUS_LABELS = { NEW: "New", REVIEWING: "Reviewing", SHORTLISTED: "Shortlisted", REJECTED: "Rejected", HIRED: "Hired" };

const ResumeSchema = new Schema(
  {
    // Path inside RESUME_ROOT (never served publicly; downloaded through GET /api/careers/:id/resume)
    relativePath: { type: String, required: true },
    originalName: { type: String, trim: true, maxlength: 200 },
    size: { type: Number },
    mimeType: { type: String, default: "application/pdf" },
  },
  { _id: false }
);

const CareerApplicationSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [3, "Name must be at least 3 letters"],
      maxlength: [60, "Name can be at most 60 characters"],
    },
    phone: {
      type: String,
      required: [true, "Phone number is required"],
      trim: true,
      match: [/^\+91[6-9]\d{9}$/, "Please enter a valid 10-digit mobile number"],
    },
    email: { type: String, required: [true, "Email is required"], trim: true, lowercase: true },
    position: { type: String, enum: CAREER_POSITIONS, required: [true, "Position is required"], index: true },
    experience: { type: String, enum: CAREER_EXPERIENCE, required: [true, "Experience is required"] },
    coverLetter: { type: String, trim: true, maxlength: 5000 },
    resume: { type: ResumeSchema, required: true },
    source: { type: String, trim: true, maxlength: 200, default: "careers" },
    status: { type: String, enum: CAREER_STATUSES, default: "NEW", index: true },
    // Internal note from the team (not shown to the applicant)
    notes: { type: String, trim: true, maxlength: 2000 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

CareerApplicationSchema.index({ createdAt: -1 });

export const CareerApplication = model("CareerApplication", CareerApplicationSchema);
