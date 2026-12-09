import mongoose from "mongoose";
import { Blog, BLOG_STATUSES, BLOG_CATEGORIES, slugify } from "../models/Blogs.Schema.js";
import { BlogSessionView, BlogDailyStats } from "../models/BlogAnalytics.Schema.js";
import { BlogActivity, BLOG_ACTIVITY_ACTIONS, logBlogActivity } from "../models/BlogActivity.Schema.js";
import { AppError, requireFields } from "../utils/AppError.js";
import { runInTransaction } from "../lib/transaction.js";
import { stageCover, commitCover, discardCover, coverUrl, removeBlogFolder } from "../lib/blogStorage.js";

const PAGE_SIZE = 10; // blogs per page on public lists (keeps responses small)
const AUTHOR_FIELDS = "fullName userName userProfileImage userBio";
const LIST_FIELDS = "-content"; // lists never send the full article

const isAdmin = (user) => user?.role === "admin";
const isApproved = (user) => user && (isAdmin(user) || user.userVerified);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Editors manage their own blogs; admins manage all of them. */
function canManage(user, blog) {
  if (!isApproved(user)) return false;
  return isAdmin(user) || blog.author?._id?.equals?.(user._id) || blog.author?.equals?.(user._id);
}

function pageOf(query, max = PAGE_SIZE) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(max, Math.max(1, parseInt(query.limit, 10) || max));
  return { page, limit, skip: (page - 1) * limit };
}

/** Turns "a, b" / ["a","b"] / '["a","b"]' (multipart) into a clean array. */
function toList(value) {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  const s = String(value).trim();
  if (s.startsWith("[")) {
    try {
      return toList(JSON.parse(s));
    } catch {
      /* fall through */
    }
  }
  return s ? s.split(",").map((v) => v.trim()).filter(Boolean) : [];
}

const TEXT_FIELDS = ["title", "content", "imageAlt", "excerpt", "metaTitle", "metaDescription"];

/** The editable fields from a request body. Empty optional fields are cleared so they are rebuilt from the content. */
function readBody(body) {
  const out = {};
  for (const f of TEXT_FIELDS) {
    if (body[f] === undefined) continue;
    const v = String(body[f]);
    out[f] = f === "content" ? v : v.trim();
    if (out[f] === "" && f !== "title" && f !== "content") out[f] = undefined;
  }
  if (body.blogSlug !== undefined && String(body.blogSlug).trim()) out.blogSlug = slugify(String(body.blogSlug));
  const keywords = toList(body.metaKeywords);
  if (keywords) out.metaKeywords = keywords.slice(0, 20);
  if (body.status !== undefined) {
    if (!BLOG_STATUSES.includes(body.status)) throw new AppError(400, `status must be one of: ${BLOG_STATUSES.join(", ")}`, "INVALID_STATUS");
    out.status = body.status;
  }
  if (body.category !== undefined) {
    const c = String(body.category).trim();
    if (c && !BLOG_CATEGORIES.includes(c)) throw new AppError(400, `category must be one of: ${BLOG_CATEGORIES.join(", ")}`, "INVALID_CATEGORY");
    out.category = c || undefined; // empty clears it
  }
  return out;
}

/* ---------- activity helpers ---------- */
const words = (html) => (String(html || "").replace(/<[^>]*>/g, " ").match(/\S+/g) || []).length;
const clip = (v) => (v === undefined || v === null || v === "" ? undefined : String(v).slice(0, 200));
const TRACKED_FIELDS = ["title", "blogSlug", "status", "category", "content", "excerpt", "imageAlt", "metaTitle", "metaDescription", "metaKeywords"];

/** What changed between two versions of a blog, for the activity log. */
function diffBlog(before, after, coverReplaced) {
  const changes = [];
  for (const f of TRACKED_FIELDS) {
    let a = before[f];
    let b = after[f];
    if (f === "metaKeywords") {
      a = (a || []).join(", ");
      b = (b || []).join(", ");
    }
    if ((a ?? "") === (b ?? "")) continue;
    if (f === "content") changes.push({ field: "content", from: `${words(a)} words`, to: `${words(b)} words` });
    else changes.push({ field: f, from: clip(a), to: clip(b) });
  }
  if (coverReplaced) changes.push({ field: "cover", to: "New cover image" });
  return changes;
}

function statusAction(from, to) {
  if (from === to) return "updated";
  if (to === "published") return "published";
  if (to === "archived") return "archived";
  if (from === "published") return "unpublished";
  return "moved_to_draft";
}

/** A free slug: "my-title", then "my-title-2", ... */
// Blogs live at <domain>/<slug>.html, so a slug must never be the name of a site page or folder
const RESERVED_SLUGS = new Set([
  "index", "blog", "blogs", "login", "signup", "verify-email", "dashboard", "admin", "account",
  "assets", "css", "js", "api", "uploads", "images", "favicon", "robots", "sitemap", "node-modules",
]);

async function uniqueSlug(base, exceptId) {
  let root = slugify(base) || "blog";
  if (RESERVED_SLUGS.has(root)) root = `${root}-post`;
  for (let i = 1; i < 1000; i++) {
    const slug = i === 1 ? root : `${root}-${i}`;
    const taken = await Blog.exists({ blogSlug: slug, ...(exceptId && { _id: { $ne: exceptId } }) });
    if (!taken) return slug;
  }
  throw new AppError(500, "Could not create a unique slug");
}

/** Publishing (or un-publishing) needs blogs.publish. */
function checkPublish(user, fromStatus, toStatus) {
  const touchesPublished = toStatus !== undefined && toStatus !== fromStatus && (toStatus === "published" || fromStatus === "published");
  if (touchesPublished && !user.hasPermission("blogs.publish")) {
    throw new AppError(403, "You don't have permission to publish or unpublish blogs (blogs.publish)", "PERMISSION_DENIED", { required: ["blogs.publish"] });
  }
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

/**
 * GET /api/blogs?page=1&search=yoga&sort=newest|oldest&category=Wellness&limit=6&exclude=<blog id>
 * (exclude: leave one blog out, e.g. the featured story shown above the list)
 * Published blogs only, 10 per page, without the article body.
 */
export async function listBlogs(req, res) {
  const { page, limit, skip } = pageOf(req.query);
  const filter = { status: "published" };
  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) filter.title = new RegExp(escapeRegex(search), "i");
  const category = String(req.query.category || "").trim();
  if (category) {
    if (!BLOG_CATEGORIES.includes(category)) throw new AppError(400, `category must be one of: ${BLOG_CATEGORIES.join(", ")}`, "INVALID_CATEGORY");
    filter.category = category;
  }
  const exclude = String(req.query.exclude || "");
  if (mongoose.isValidObjectId(exclude)) filter._id = { $ne: exclude };
  const sort = req.query.sort === "oldest" ? { publishedAt: 1, _id: 1 } : { publishedAt: -1, _id: -1 };

  const [blogs, total] = await Promise.all([
    Blog.find(filter).select(LIST_FIELDS).sort(sort).skip(skip).limit(limit).populate("author", AUTHOR_FIELDS),
    Blog.countDocuments(filter),
  ]);
  res.json({ success: true, blogs, total, page, limit, pages: Math.ceil(total / limit) || 1 });
}

/**
 * GET /api/blogs/:slug
 * Published blogs for everyone; drafts only for people who can manage them.
 * Reading does not count a view: the page calls POST /api/blogs/:slug/view once per browser session.
 */
export async function getBlogBySlug(req, res) {
  const blog = await Blog.findOne({ blogSlug: String(req.params.slug).toLowerCase() }).populate("author", AUTHOR_FIELDS);
  if (!blog || (blog.status !== "published" && !canManage(req.user, blog))) {
    throw new AppError(404, "Blog not found", "NOT_FOUND");
  }

  // Up to 3 other recent posts for "Keep reading"
  const related = await Blog.find({ status: "published", _id: { $ne: blog._id } })
    .select("title blogSlug imageSrc imageAlt excerpt category publishedAt readingTime")
    .sort({ publishedAt: -1 })
    .limit(3);

  res.json({ success: true, blog, related });
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */


/**
 * POST /api/blogs/:slug/view     header X-Session-Id: <visitor id>
 * Counts one view per visitor session. The website calls it once per browser session per blog
 * (reloads don't call it). Here a visitor is their id + IP: the same visitor is not counted again
 * within 30 minutes, even if the API is called directly.
 */
export async function recordBlogView(req, res) {
  const blog = await Blog.findOne({ blogSlug: String(req.params.slug).toLowerCase(), status: "published" }).select("_id stats");
  if (!blog) throw new AppError(404, "Blog not found", "NOT_FOUND");

  const raw = String(req.get("x-session-id") || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64);
  const sessionId = raw || `anon-${req.ip}-${(req.get("user-agent") || "").slice(0, 40)}`;
  const { counted, isUnique } = await BlogSessionView.recordVisit({
    blogId: blog._id,
    sessionId,
    userId: req.user?._id,
    ip: req.ip,
    userAgent: req.get("user-agent"),
    referrer: String(req.body?.referrer || req.get("referer") || "").slice(0, 300) || undefined,
    utm: req.body?.utm,
  });
  const stats = {
    totalViews: (blog.stats?.totalViews || 0) + (counted ? 1 : 0),
    uniqueViews: (blog.stats?.uniqueViews || 0) + (isUnique ? 1 : 0),
  };
  res.json({ success: true, counted, stats });
}
/** GET /api/blogs/manage?page=&limit=&search=&status=  — own blogs (admins: all), every status. */
export async function listManageBlogs(req, res) {
  const { page, limit, skip } = pageOf(req.query, 50);
  const filter = isAdmin(req.user) ? {} : { author: req.user._id };
  if (req.query.status && BLOG_STATUSES.includes(req.query.status)) filter.status = req.query.status;
  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) filter.title = new RegExp(escapeRegex(search), "i");
  const category = String(req.query.category || "").trim();
  if (category && BLOG_CATEGORIES.includes(category)) filter.category = category;

  const [blogs, total] = await Promise.all([
    Blog.find(filter).select(LIST_FIELDS).sort({ updatedAt: -1 }).skip(skip).limit(limit).populate("author", AUTHOR_FIELDS),
    Blog.countDocuments(filter),
  ]);
  res.json({ success: true, blogs, total, page, limit, pages: Math.ceil(total / limit) || 1 });
}

/** GET /api/blogs/manage/:id — full blog for the editor. */
export async function getManageBlog(req, res) {
  const blog = await Blog.findById(req.params.id).populate("author", AUTHOR_FIELDS);
  if (!blog || !canManage(req.user, blog)) throw new AppError(404, "Blog not found", "NOT_FOUND");
  res.json({ success: true, blog });
}

/**
 * POST /api/blogs   multipart: cover (image file), title, content, status?, blogSlug?, excerpt?,
 *                   imageAlt?, metaTitle?, metaDescription?, metaKeywords?
 * Needs blogs.create (and blogs.publish to publish straight away).
 */
export async function createBlog(req, res) {
  const body = req.body ?? {};
  requireFields(body, ["title", "content"]);
  if (!req.file) throw new AppError(400, 'Please add a cover image in the "cover" field', "NO_FILE");

  const data = readBody(body);
  checkPublish(req.user, "draft", data.status);
  data.blogSlug = await uniqueSlug(data.blogSlug || data.title);

  const staged = await stageCover({ title: data.title, file: req.file });
  let blog;
  try {
    blog = await runInTransaction(async (session) => {
      const doc = new Blog({ ...data, author: req.user._id, imagePath: staged.finalPath, imageSrc: coverUrl(staged.finalPath) });
      await doc.save({ session });
      await logBlogActivity({ blog: doc, action: "created", user: req.user, changes: [{ field: "status", to: doc.status }] }, session);
      return doc;
    });
  } catch (err) {
    await discardCover(staged);
    throw err;
  }
  await commitCover(staged);
  await blog.populate("author", AUTHOR_FIELDS);

  res.status(201).json({ success: true, message: blog.status === "published" ? "Blog published" : "Draft saved", blog });
}

/**
 * PATCH /api/blogs/:id   multipart or JSON, any of the create fields. A new "cover" replaces the old image,
 * which is deleted once the change is saved. A title change moves the image to blogs/<new title>/<new title>.<ext>.
 * Runs in a transaction; on any error nothing changes (database or files).
 */
export async function updateBlog(req, res) {
  const body = req.body ?? {};
  const data = readBody(body);
  if (data.title === "") throw new AppError(400, "Title can't be empty", "MISSING_FIELDS");
  if (data.content !== undefined && !data.content.replace(/<[^>]*>/g, "").trim()) throw new AppError(400, "Content can't be empty", "MISSING_FIELDS");
  if (!Object.keys(data).length && !req.file && !("excerpt" in body) && !("metaTitle" in body)) {
    throw new AppError(400, "Nothing to update", "NO_CHANGES");
  }

  const current = await Blog.findById(req.params.id);
  if (!current || !canManage(req.user, current)) throw new AppError(404, "Blog not found", "NOT_FOUND");
  checkPublish(req.user, current.status, data.status);
  if (data.blogSlug && data.blogSlug !== current.blogSlug) data.blogSlug = await uniqueSlug(data.blogSlug, current._id);

  const previousPath = current.imagePath;
  const staged = await stageCover({ title: data.title || current.title, file: req.file, currentPath: previousPath });

  let blog;
  try {
    blog = await runInTransaction(async (session) => {
      // Re-read inside the transaction so a retry starts from fresh data
      const doc = await Blog.findById(current._id).session(session);
      if (!doc) throw new AppError(404, "Blog not found", "NOT_FOUND");
      const before = doc.toObject();
      for (const [k, v] of Object.entries(data)) doc.set(k, v);
      if (staged) {
        doc.imagePath = staged.finalPath;
        doc.imageSrc = coverUrl(staged.finalPath);
      }
      await doc.save({ session });
      const changes = diffBlog(before, doc.toObject(), !!req.file);
      if (changes.length) {
        await logBlogActivity({ blog: doc, action: statusAction(before.status, doc.status), changes, user: req.user }, session);
      }
      return doc;
    });
  } catch (err) {
    await discardCover(staged);
    throw err;
  }
  await commitCover(staged, previousPath);
  await blog.populate("author", AUTHOR_FIELDS);

  res.json({ success: true, message: "Blog updated", blog });
}

/** DELETE /api/blogs/:id — the blog, its analytics and its image folder. */
export async function deleteBlog(req, res) {
  const blog = await Blog.findById(req.params.id);
  if (!blog || !canManage(req.user, blog)) throw new AppError(404, "Blog not found", "NOT_FOUND");

  await runInTransaction(async (session) => {
    await Blog.deleteOne({ _id: blog._id }, { session });
    await logBlogActivity({ blog, action: "deleted", user: req.user }, session);
    await BlogSessionView.deleteMany({ blog: blog._id }, { session });
    await BlogDailyStats.deleteMany({ blog: blog._id }, { session });
  });
  await removeBlogFolder(blog.imagePath).catch((err) => console.error("Blog folder not removed:", err.message));

  res.json({ success: true, message: `"${blog.title}" deleted` });
}

/* ------------------------------------------------------------------ */
/* Analytics                                                           */
/* ------------------------------------------------------------------ */

const dayKey = (d) => d.toISOString().slice(0, 10);

/**
 * GET /api/blogs/analytics?days=30&blog=<id>
 * Views per day, totals, top blogs and devices for the period. Needs analytics.view.
 */
export async function getAnalytics(req, res) {
  const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
  const to = new Date();
  const from = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate() - (days - 1)));
  const range = { $gte: dayKey(from), $lte: dayKey(to) };

  const blogFilter = {};
  if (req.query.blog) {
    if (!/^[a-f0-9]{24}$/i.test(req.query.blog)) throw new AppError(400, "Invalid blog id", "INVALID_ID");
    blogFilter.blog = mongoose.Types.ObjectId.createFromHexString(req.query.blog);
  }

  const [daily, top, devices, sessions, counts, allTime] = await Promise.all([
    BlogDailyStats.aggregate([
      { $match: { ...blogFilter, date: range } },
      { $group: { _id: "$date", totalViews: { $sum: "$totalViews" }, uniqueViews: { $sum: "$uniqueViews" } } },
      { $sort: { _id: 1 } },
    ]),
    BlogDailyStats.aggregate([
      { $match: { ...blogFilter, date: range } },
      { $group: { _id: "$blog", totalViews: { $sum: "$totalViews" }, uniqueViews: { $sum: "$uniqueViews" } } },
      { $sort: { totalViews: -1 } },
      { $limit: 10 },
      { $lookup: { from: "blogs", localField: "_id", foreignField: "_id", as: "blog", pipeline: [{ $project: { title: 1, blogSlug: 1, imageSrc: 1, status: 1, publishedAt: 1 } }] } },
      { $unwind: "$blog" },
    ]),
    BlogSessionView.aggregate([
      { $match: { ...blogFilter, lastVisitAt: { $gte: from } } },
      { $group: { _id: "$deviceType", sessions: { $sum: 1 } } },
      { $sort: { sessions: -1 } },
    ]),
    BlogSessionView.countDocuments({ ...blogFilter, lastVisitAt: { $gte: from } }),
    Blog.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    Blog.aggregate([
      { $match: blogFilter.blog ? { _id: blogFilter.blog } : {} },
      { $group: { _id: null, totalViews: { $sum: "$stats.totalViews" }, uniqueViews: { $sum: "$stats.uniqueViews" } } },
    ]),
  ]);

  // Every day in the range, with 0 for days without views
  const byDay = Object.fromEntries(daily.map((d) => [d._id, d]));
  const series = [];
  for (let i = 0; i < days; i++) {
    const key = dayKey(new Date(from.getTime() + i * 86400000));
    series.push({ date: key, totalViews: byDay[key]?.totalViews || 0, uniqueViews: byDay[key]?.uniqueViews || 0 });
  }
  const sum = (k) => series.reduce((a, d) => a + d[k], 0);
  const statusCounts = Object.fromEntries(BLOG_STATUSES.map((s) => [s, counts.find((c) => c._id === s)?.count || 0]));

  res.json({
    success: true,
    range: { from: dayKey(from), to: dayKey(to), days },
    totals: { totalViews: sum("totalViews"), uniqueViews: sum("uniqueViews"), visitors: sessions },
    allTime: { totalViews: allTime[0]?.totalViews || 0, uniqueViews: allTime[0]?.uniqueViews || 0 },
    blogs: statusCounts,
    series,
    topBlogs: top.map((t) => ({ ...t.blog, totalViews: t.totalViews, uniqueViews: t.uniqueViews })),
    devices: devices.map((d) => ({ device: d._id || "unknown", sessions: d.sessions })),
  });
}

/* ------------------------------------------------------------------ */
/* Activity (admins)                                                   */
/* ------------------------------------------------------------------ */

/**
 * GET /api/blogs/activity?page=1&limit=20&action=published&blog=<id>&search=<title>
 * Every create / publish / unpublish / archive / draft / update / delete, newest first.
 */
export async function listBlogActivity(req, res) {
  const { page, limit, skip } = pageOf(req.query, 50);
  const filter = {};
  if (req.query.action) {
    if (!BLOG_ACTIVITY_ACTIONS.includes(req.query.action)) throw new AppError(400, "Unknown action", "INVALID_ACTION");
    filter.action = req.query.action;
  }
  if (req.query.blog) {
    if (!mongoose.isValidObjectId(req.query.blog)) throw new AppError(400, "Invalid blog id", "INVALID_ID");
    filter.blog = req.query.blog;
  }
  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) filter.$or = [{ blogTitle: new RegExp(escapeRegex(search), "i") }, { blogSlug: new RegExp(escapeRegex(search), "i") }];

  const [activity, total] = await Promise.all([
    BlogActivity.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate("user", "fullName userName userProfileImage").lean(),
    BlogActivity.countDocuments(filter),
  ]);
  res.json({ success: true, activity, total, page, limit, pages: Math.ceil(total / limit) || 1 });
}
