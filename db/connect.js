import dns from "dns";
import mongoose from "mongoose";
import { config } from "../lib/config.js";

// mongodb+srv:// needs a DNS SRV lookup. Some machines (VPNs, local DNS proxies) point Node at
// 127.0.0.1, which refuses SRV queries -> "querySrv ECONNREFUSED". Use public resolvers in that case.
// Override with DNS_SERVERS=1.1.1.1,8.8.8.8 in .env.
function ensureSrvResolvable(uri) {
  if (!uri?.startsWith("mongodb+srv://")) return;
  const custom = process.env.DNS_SERVERS?.split(",").map((s) => s.trim()).filter(Boolean);
  const current = dns.getServers();
  const loopbackOnly = current.every((s) => s.startsWith("127.") || s === "::1");
  if (custom?.length) dns.setServers(custom);
  else if (loopbackOnly) dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

export async function connectDB() {
  mongoose.set("strictQuery", true);
  ensureSrvResolvable(config.mongoUri);
  await mongoose.connect(config.mongoUri);
  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
}
