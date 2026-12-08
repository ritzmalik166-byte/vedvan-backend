import { Schema, model } from "mongoose";
import { config } from "../lib/config.js";

export const IMAGE_CATEGORIES = ["avatar", "blog", "general"];

/**
 * An image file stored on disk at  UPLOAD_ROOT/<folder>/<fileName>
 * where folder is the owner's username at upload time.
 */
const ImageSchema = new Schema(
  {
    owner: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    folder: { type: String, required: true }, // owner's username
    fileName: { type: String, required: true }, // e.g. "living-room.jpg"
    relativePath: { type: String, required: true, unique: true }, // "<folder>/<fileName>"
    originalName: { type: String, trim: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true }, // bytes
    alt: { type: String, trim: true, maxlength: 200, default: "" },
    category: { type: String, enum: IMAGE_CATEGORIES, default: "general", index: true },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

ImageSchema.virtual("url").get(function () {
  return `${config.publicUploadBaseUrl}/${this.relativePath.split("/").map(encodeURIComponent).join("/")}`;
});

export const Image = model("Image", ImageSchema);
