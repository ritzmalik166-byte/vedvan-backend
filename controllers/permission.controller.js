import { User } from "../models/User.Schema.js";
import { FEATURES } from "../lib/features.js";

/**
 * GET /api/admin/permissions — the features registered in lib/features.js, with how many
 * employees (non-admins) have each feature / permission. Read-only: features are added in code.
 */
export async function listPermissions(_req, res) {
  const counts = await User.aggregate([
    { $match: { role: { $ne: "admin" } } },
    { $unwind: "$permissions" },
    { $group: { _id: "$permissions", users: { $addToSet: "$_id" } } },
  ]);
  const usersByKey = Object.fromEntries(counts.map((c) => [c._id, c.users.map(String)]));

  const features = FEATURES.map((f) => {
    const users = new Set(f.permissions.flatMap((p) => usersByKey[p.key] || []));
    return {
      ...f,
      userCount: users.size,
      permissions: f.permissions.map((p) => ({ ...p, userCount: (usersByKey[p.key] || []).length })),
    };
  });
  res.json({ success: true, features });
}
