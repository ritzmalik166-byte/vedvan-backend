/**
 * Creates the first admin (or promotes an existing user). Admins have every feature (see lib/features.js).
 * Usage: set ADMIN_* in .env, then  npm run create-admin
 */
import mongoose from "mongoose";
import { connectDB } from "../db/connect.js";
import { User } from "../models/User.Schema.js";

const { ADMIN_FULL_NAME, ADMIN_USERNAME, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !ADMIN_USERNAME) {
    throw new Error("Set ADMIN_EMAIL, ADMIN_USERNAME and ADMIN_PASSWORD in .env");
  }
  await connectDB();

  const email = ADMIN_EMAIL.toLowerCase();
  let user = await User.findOne({ email });
  if (user) {
    Object.assign(user, { role: "admin", emailVerified: true, userVerified: true, isActive: true });
    await user.save();
    console.log(`Existing user ${email} is now an admin`);
  } else {
    user = await User.create({
      fullName: ADMIN_FULL_NAME || "Admin",
      userName: ADMIN_USERNAME,
      email,
      password: ADMIN_PASSWORD,
      role: "admin",
      emailVerified: true,
      userVerified: true,
      approvedAt: new Date(),
    });
    console.log(`Admin created: ${email} (@${user.userName})`);
  }
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
