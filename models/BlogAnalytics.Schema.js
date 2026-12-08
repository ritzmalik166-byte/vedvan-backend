import { Schema, model } from "mongoose";
import crypto from "crypto";
import { Blog } from "./Blogs.Schema.js";

/*
 * How visits are counted
 * ----------------------
 * Every visitor carries a sessionId (a visitor id kept by the website). Then:
 *   - total view  = one per visit session: a visitor (id + IP) opening the blog again
 *                   within SESSION_MINUTES is the same session and is not counted again
 *   - unique view = the first time a given visitor opens a given blog
 *
 * Three places are updated on each visit:
 *   1. BlogSessionView  - one document per (blog, session): details + view count
 *   2. BlogDailyStats   - one document per (blog, day): for charts / date ranges
 *   3. Blog.stats       - running totals for quick display on the blog itself
 */

export const DEVICE_TYPES = ["desktop", "mobile", "tablet", "bot", "unknown"];

const detectDevice = (ua = "") => {
  const s = ua.toLowerCase();
  if (!s) return "unknown";
  if (/bot|crawler|spider|crawling|slurp|preview/.test(s)) return "bot";
  if (/ipad|tablet|(android(?!.*mobile))/.test(s)) return "tablet";
  if (/mobi|iphone|ipod|android/.test(s)) return "mobile";
  return "desktop";
};

// Store a hash, never the raw IP address
const hashIp = (ip) =>
  ip
    ? crypto
        .createHash("sha256")
        .update(ip + (process.env.IP_HASH_SALT || ""))
        .digest("hex")
    : undefined;

export const SESSION_MINUTES = 30;

const toDayKey = (date) => date.toISOString().slice(0, 10); // "YYYY-MM-DD" (UTC)

/* ---------------------------------------------------------------- */
/* 1. One document per blog + session                                */
/* ---------------------------------------------------------------- */
const BlogSessionViewSchema = new Schema(
  {
    blog: { type: Schema.Types.ObjectId, ref: "Blog", required: true },
    sessionId: { type: String, required: true, trim: true },
    user: { type: Schema.Types.ObjectId, ref: "User" }, // if logged in

    views: { type: Number, default: 1 }, // counted visit sessions of this visitor on this blog
    lastCountedAt: { type: Date, default: Date.now }, // start of the current visit session
    firstVisitAt: { type: Date, default: Date.now },
    lastVisitAt: { type: Date, default: Date.now },

    ipHash: { type: String },
    userAgent: { type: String, trim: true },
    deviceType: { type: String, enum: DEVICE_TYPES, default: "unknown" },
    referrer: { type: String, trim: true },
    country: { type: String, trim: true },
    utm: {
      source: { type: String, trim: true },
      medium: { type: String, trim: true },
      campaign: { type: String, trim: true },
    },
  },
  { timestamps: true }
);

// Guarantees a session is counted as unique only once per blog
BlogSessionViewSchema.index({ blog: 1, sessionId: 1 }, { unique: true });
BlogSessionViewSchema.index({ blog: 1, firstVisitAt: -1 });
BlogSessionViewSchema.index({ sessionId: 1 });

/* ---------------------------------------------------------------- */
/* 2. One document per blog + day                                    */
/* ---------------------------------------------------------------- */
const BlogDailyStatsSchema = new Schema(
  {
    blog: { type: Schema.Types.ObjectId, ref: "Blog", required: true },
    date: { type: String, required: true }, // "YYYY-MM-DD"
    totalViews: { type: Number, default: 0 },
    uniqueViews: { type: Number, default: 0 },
  },
  { timestamps: true }
);

BlogDailyStatsSchema.index({ blog: 1, date: 1 }, { unique: true });
BlogDailyStatsSchema.index({ date: 1 });

/* ---------------------------------------------------------------- */
/* Record a visit                                                    */
/* ---------------------------------------------------------------- */
/**
 * await BlogSessionView.recordVisit({
 *   blogId, sessionId, userId, ip, userAgent, referrer, country, utm
 * });
 * Returns { counted, isUnique }: counted is false when this visitor (same id and IP) already
 * has a view in the last SESSION_MINUTES, e.g. a page reload.
 */
BlogSessionViewSchema.statics.recordVisit = async function ({
  blogId,
  sessionId,
  userId,
  ip,
  userAgent,
  referrer,
  country,
  utm,
}) {
  if (!blogId || !sessionId) throw new Error("blogId and sessionId are required");

  const now = new Date();
  const cutoff = new Date(now.getTime() - SESSION_MINUTES * 60 * 1000);
  const ipHash = hashIp(ip);
  const filter = { blog: blogId, sessionId };

  // 1. Returning visitor whose last session has ended (or who comes from another IP): a new view.
  //    The condition is part of the update, so two requests at once can't both count.
  const repeat = await this.updateOne(
    { ...filter, $or: [{ lastCountedAt: { $lt: cutoff } }, { lastCountedAt: { $exists: false } }, { ipHash: { $ne: ipHash } }] },
    { $inc: { views: 1 }, $set: { lastVisitAt: now, lastCountedAt: now, ipHash, ...(userId && { user: userId }) } }
  );
  let counted = repeat.modifiedCount === 1;
  let isUnique = false;

  if (!counted) {
    // Known visitor still inside their session (e.g. a reload): not counted
    if (await this.exists(filter)) {
      await this.updateOne(filter, { $set: { lastVisitAt: now } });
      return { counted: false, isUnique: false };
    }
    // 2. First visit ever: insert. The unique index turns a simultaneous duplicate into "same session".
    try {
      await this.create({
        blog: blogId,
        sessionId,
        user: userId,
        firstVisitAt: now,
        lastVisitAt: now,
        lastCountedAt: now,
        ipHash,
        userAgent,
        deviceType: detectDevice(userAgent),
        referrer,
        country,
        utm,
      });
      counted = true;
      isUnique = true;
    } catch (err) {
      if (err.code !== 11000) throw err;
      await this.updateOne(filter, { $set: { lastVisitAt: now } }); // same session: not counted
      return { counted: false, isUnique: false };
    }
  }

  const inc = { totalViews: 1, ...(isUnique && { uniqueViews: 1 }) };
  await Promise.all([
    BlogDailyStats.updateOne({ blog: blogId, date: toDayKey(now) }, { $inc: inc }, { upsert: true }),
    Blog.updateOne({ _id: blogId }, { $inc: { "stats.totalViews": 1, ...(isUnique && { "stats.uniqueViews": 1 }) } }),
  ]);

  return { counted, isUnique };
};

/**
 * Totals for one blog between two dates ("YYYY-MM-DD", inclusive).
 * Returns { totalViews, uniqueViews, daily: [{ date, totalViews, uniqueViews }] }
 */
BlogDailyStatsSchema.statics.getRange = async function (blogId, from, to) {
  const daily = await this.find({ blog: blogId, date: { $gte: from, $lte: to } })
    .sort({ date: 1 })
    .select("date totalViews uniqueViews -_id")
    .lean();

  return daily.reduce(
    (acc, d) => {
      acc.totalViews += d.totalViews;
      acc.uniqueViews += d.uniqueViews;
      return acc;
    },
    { totalViews: 0, uniqueViews: 0, daily }
  );
};

export const BlogSessionView = model("BlogSessionView", BlogSessionViewSchema);
export const BlogDailyStats = model("BlogDailyStats", BlogDailyStatsSchema);
