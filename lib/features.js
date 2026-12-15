/**
 * Every dashboard feature, registered in code (there is no "create permission" form).
 *
 * A feature groups the permission keys that the API checks with requirePermission / requireFeature.
 * Admins always have every feature. Editors start with none: an admin assigns them from the
 * Permissions tab, and only those features show up in the editor's dashboard.
 *
 * To add a feature: add it here, protect its routes with requireFeature("<key>") or
 * requirePermission("<permission key>"), and add a nav entry with data-feature="<key>".
 */
export const FEATURES = [
  {
    key: "blogs",
    name: "Blogs",
    description: "Write, update, publish and delete blogs",
    permissions: [
      { key: "blogs.create", name: "Create blogs" },
      { key: "blogs.edit", name: "Edit blogs" },
      { key: "blogs.publish", name: "Publish / unpublish blogs" },
      { key: "blogs.delete", name: "Delete blogs" },
    ],
  },
  {
    key: "analytics",
    name: "Blog analytics",
    description: "Views and reading stats for blogs",
    permissions: [{ key: "analytics.view", name: "View blog analytics" }],
  },
  {
    key: "activity",
    name: "Blog activity",
    description: "Log of who created, edited, published or deleted blogs",
    permissions: [{ key: "activity.view", name: "View blog activity" }],
  },
  {
    key: "enquiries",
    name: "Enquiries",
    description: "Enquiries sent from the website's contact forms",
    permissions: [
      { key: "enquiries.view", name: "View enquiries" },
      { key: "enquiries.manage", name: "Update enquiry status and notes" },
      { key: "enquiries.delete", name: "Delete enquiries" },
    ],
  },
  {
    key: "careers",
    name: "Career applications",
    description: "Job applications and résumés sent from the Careers page",
    permissions: [
      { key: "careers.view", name: "View applications and download résumés" },
      { key: "careers.manage", name: "Update application status and notes" },
      { key: "careers.delete", name: "Delete applications" },
    ],
  },
];

export const PERMISSION_KEYS = FEATURES.flatMap((f) => f.permissions.map((p) => p.key));
const KNOWN = new Set(PERMISSION_KEYS);
const BY_FEATURE = Object.fromEntries(FEATURES.map((f) => [f.key, f.permissions.map((p) => p.key)]));

export const isPermissionKey = (key) => KNOWN.has(key);
export const featurePermissionKeys = (featureKey) => BY_FEATURE[featureKey] || [];

/** What a user can use: { features: ["blogs", ...], permissions: ["blogs.create", ...] }. Admins get everything. */
export function accessFor(user) {
  const permissions = user?.role === "admin" ? [...PERMISSION_KEYS] : (user?.permissions || []).filter(isPermissionKey);
  const features = FEATURES.filter((f) => f.permissions.some((p) => permissions.includes(p.key))).map((f) => f.key);
  return { features, permissions };
}
