import { Schema, model } from "mongoose";

export const BLOG_STATUSES = ["draft", "published", "archived"];
// Filters on the public blog list (blogs.html)
export const BLOG_CATEGORIES = ["Wellness", "Architecture", "Nature", "Lifestyle", "Insights", "News & Updates"];

export const slugify = (text) =>
  text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

const BlogSchema = new Schema(
  {
    title: {
      type: String,
      required: [true, "Title is required"],
      trim: true,
      maxlength: 200,
    },
    blogSlug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug can contain lowercase letters, numbers and hyphens only"],
    },
    content: { type: String, required: [true, "Content is required"] },

    imageSrc: { type: String, required: [true, "Cover image is required"], trim: true }, // public URL
    imagePath: { type: String, trim: true }, // "blogs/<title>/<title>.<ext>" inside UPLOAD_ROOT
    imageAlt: { type: String, trim: true, maxlength: 200 },

    excerpt: { type: String, trim: true, maxlength: 300 },
    category: { type: String, enum: BLOG_CATEGORIES },

    // SEO
    metaTitle: { type: String, trim: true, maxlength: 70 },
    metaDescription: { type: String, trim: true, maxlength: 170 },
    metaKeywords: [{ type: String, trim: true }],

    author: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    status: { type: String, enum: BLOG_STATUSES, default: "draft" },
    publishedAt: { type: Date },
    readingTime: { type: Number, default: 0 },

    stats: {
      totalViews: { type: Number, default: 0 },
      uniqueViews: { type: Number, default: 0 },
    },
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

BlogSchema.index({ status: 1, publishedAt: -1 });
BlogSchema.index({ status: 1, category: 1, publishedAt: -1 });
BlogSchema.index({ author: 1, updatedAt: -1 });
BlogSchema.index({ title: "text", content: "text" });

BlogSchema.pre("validate", function () {
  // Slug from the title if none was given
  if (!this.blogSlug && this.title) this.blogSlug = slugify(this.title);
  else if (this.isModified("blogSlug")) this.blogSlug = slugify(this.blogSlug);

  // Reading time at ~200 words per minute (HTML tags stripped)
  if (this.isModified("content")) {
    const words = this.content.replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean).length;
    this.readingTime = Math.max(1, Math.ceil(words / 200));
  }

  // Excerpt from the content when none was given
  if (!this.excerpt && this.content) {
    const text = this.content.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    this.excerpt = text.length > 220 ? `${text.slice(0, 217).replace(/\s+\S*$/, "")}…` : text;
  }

  // SEO fallbacks
  if (!this.metaTitle && this.title) this.metaTitle = this.title.slice(0, 70);
  if (!this.metaDescription && this.excerpt) this.metaDescription = this.excerpt.slice(0, 170);

  // Set publishedAt the first time the blog is published
  if (this.isModified("status") && this.status === "published" && !this.publishedAt) {
    this.publishedAt = new Date();
  }
});

BlogSchema.virtual("isPublished").get(function () {
  return this.status === "published";
});

export const Blog = model("Blog", BlogSchema);
