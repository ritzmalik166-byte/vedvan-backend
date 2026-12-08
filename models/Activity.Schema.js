import { Schema, model } from "mongoose";

export const ACTIVITY_ACTIONS = [
  "user_registered", // email verified, waiting for approval
  "profile_updated", // name / username / phone changed
  "email_changed",
  "account_deleted",
];

/**
 * Activity log. Entries with notifyAdmin = true are shown to admins
 * as notifications (unread until an admin marks them read).
 */
const ActivitySchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", index: true },
    // Copy of the user's details at the time, so the entry still makes sense if the user is deleted
    userSnapshot: {
      fullName: String,
      userName: String,
      email: String,
    },
    action: { type: String, enum: ACTIVITY_ACTIONS, required: true },
    changes: [
      {
        _id: false,
        field: { type: String, required: true },
        from: { type: String },
        to: { type: String },
      },
    ],
    message: { type: String, trim: true },

    notifyAdmin: { type: Boolean, default: true },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date },
    readBy: { type: Schema.Types.ObjectId, ref: "User" },

    ip: { type: String },
    userAgent: { type: String },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

ActivitySchema.index({ notifyAdmin: 1, isRead: 1, createdAt: -1 });
ActivitySchema.index({ user: 1, createdAt: -1 });

export const Activity = model("Activity", ActivitySchema);
