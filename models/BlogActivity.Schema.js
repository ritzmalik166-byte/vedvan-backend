import { Schema, model } from "mongoose";

/**
 * Who did what to which blog: created, published, unpublished, archived, moved to draft, updated, deleted.
 * Title and slug are copied into the entry, so it still reads correctly after a rename or delete.
 * Shown to admins in the dashboard (GET /api/blogs/activity).
 */
export const BLOG_ACTIVITY_ACTIONS = ["created", "published", "unpublished", "archived", "moved_to_draft", "updated", "deleted"];

const BlogActivitySchema = new Schema(
  {
    blog: { type: Schema.Types.ObjectId, ref: "Blog", index: true },
    blogTitle: { type: String, trim: true },
    blogSlug: { type: String, trim: true },
    status: { type: String, trim: true }, // the blog's status after the change
    action: { type: String, enum: BLOG_ACTIVITY_ACTIONS, required: true, index: true },
    changes: [
      {
        _id: false,
        field: { type: String, required: true }, // title, blogSlug, status, content, excerpt, cover, …
        from: { type: String },
        to: { type: String },
      },
    ],
    user: { type: Schema.Types.ObjectId, ref: "User", index: true },
    userSnapshot: { fullName: String, userName: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

BlogActivitySchema.index({ createdAt: -1 });

export const BlogActivity = model("BlogActivity", BlogActivitySchema);

/** Adds one entry (inside the caller's transaction when a session is given). */
export async function logBlogActivity({ blog, action, changes = [], user }, session) {
  await BlogActivity.create(
    [
      {
        blog: blog._id,
        blogTitle: blog.title,
        blogSlug: blog.blogSlug,
        status: blog.status,
        action,
        changes,
        user: user?._id,
        userSnapshot: user ? { fullName: user.fullName, userName: user.userName } : undefined,
      },
    ],
    { session: session || undefined }
  );
}
