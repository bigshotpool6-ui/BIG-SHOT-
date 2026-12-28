import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { config } from "./config.js";
import publicRoutes from "./routes/public.js";
import adminRoutes from "./routes/admin.js";
import { startTimeUpPushScheduler } from "./time-up-push.js";

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: config.clientOrigin.split(",").map((origin) => origin.trim()), methods: ["GET", "POST", "PATCH", "DELETE"], allowedHeaders: ["Content-Type", "Authorization"] }));
app.use(express.json({ limit: "20kb" }));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false }));
app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api", publicRoutes);
app.use("/api/admin", adminRoutes);
app.use((req, res) => res.status(404).json({ error: "Route not found." }));
app.use((error, _req, res, _next) => {
  console.error("API request failed:", error);
  if (error.type === "entity.parse.failed") return res.status(400).json({ error: "Request body must be valid JSON." });
  res.status(500).json({ error: "The server could not complete your request. Please try again." });
});

app.listen(config.port, () => {
  console.log(`BIG-SHOT API listening on port ${config.port}`);
  startTimeUpPushScheduler();
});
