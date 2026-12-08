import jwt from "jsonwebtoken";
import { config } from "../lib/config.js";

export const signToken = (user) =>
  jwt.sign({ sub: user._id.toString(), role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });

export const verifyToken = (token) => jwt.verify(token, config.jwtSecret);

/** Where the frontend should send the user after login / get-me. */
export const nextStep = (user) =>
  user.role === "admin" || user.userVerified ? "dashboard" : "pending";
