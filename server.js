import express from "express";
import cors from "cors";
import fs from "fs";
import { config } from "./lib/config.js";
import { connectDB } from "./db/connect.js";
import authRoutes from "./routes/auth.routes.js";
import userRoutes from "./routes/user.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import imageRoutes from "./routes/image.routes.js";
import blogRoutes from "./routes/blog.routes.js";
import enquiryRoutes from "./routes/enquiry.routes.js";
import careerRoutes from "./routes/career.routes.js";
import newsletterRoutes from "./routes/newsletter.routes.js";
import { notFound, errorHandler } from "./middleware/error.js";

const app = express();

app.set("trust proxy", 1); // behind nginx on the droplet: real client IP for rate limiting
app.use(cors({ origin: config.clientUrls, allowedHeaders: ["Content-Type", "Authorization", "X-Session-Id"] }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

// Uploaded images: UPLOAD_ROOT/<username>/<file>  →  /uploads/<username>/<file>
fs.mkdirSync(config.uploadRoot, { recursive: true });
fs.mkdirSync(config.resumeRoot, { recursive: true }); // private: never served statically
app.use(
  "/uploads",
  express.static(config.uploadRoot, {
    index: false,
    dotfiles: "deny",
    maxAge: "7d",
    setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff"),
  })
);

app.get("/api/health", (_req, res) => res.json({ success: true, status: "ok" }));
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/images", imageRoutes);
app.use("/api/blogs", blogRoutes);
app.use("/api/enquiries", enquiryRoutes);
app.use("/api/careers", careerRoutes);
app.use("/api/newsletter", newsletterRoutes);

app.use(notFound);
app.use(errorHandler);

connectDB()
  .then(() => {
    app.listen(config.port, () => {
      console.log(`API running on http://localhost:${config.port}`);
      console.log(`Images stored in ${config.uploadRoot}`);
    });
  })
  .catch((err) => {
    console.error("Failed to connect to MongoDB:", err.message);
    console.log(err);
    
    process.exit(1);
  });

export default app;
