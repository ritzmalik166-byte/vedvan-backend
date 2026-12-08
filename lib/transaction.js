import mongoose from "mongoose";

let supported = true; // set to false after the first "not supported" error

// MongoDB only supports transactions on a replica set or sharded cluster (Atlas always is).
const isUnsupported = (err) =>
  err?.code === 20 ||
  err?.originalError?.code === 20 ||
  /Transaction numbers are only allowed|replica set|does not support (transactions|retryable writes)/i.test(err?.message || "");

/**
 * Runs fn(session) inside a MongoDB transaction: every write that passes { session }
 * is committed together or not at all, and transient errors are retried.
 *
 * On a standalone MongoDB (no replica set) transactions can't run. The first write
 * then fails before anything is saved, and fn is run again without a session so the
 * app keeps working (with a one-time warning in the log).
 */
export async function runInTransaction(fn) {
  if (!supported) return fn(null);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    if (!isUnsupported(err)) throw err;
    if (supported) {
      supported = false;
      console.warn("MongoDB transactions are not available (standalone server). Use a replica set or Atlas to enable them.");
    }
    return fn(null);
  } finally {
    await session.endSession();
  }
}
