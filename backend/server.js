const http = require("http");
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
require("dotenv").config();

const { seedAdminUser } = require("./utils/seedAdmin");
const { startExpiryScheduler } = require("./utils/expirySweep");
const {
  getAllowedOrigins,
  attachSocketServer,
  closeSocketServer
} = require("./utils/socket");

const app = express();

app.use(cors({ origin: getAllowedOrigins(), credentials: true }));
app.use(express.json());

// Health check
app.get("/api/health", (req, res) => {
  res.json({ message: "FoodRescue API is running" });
});

// Routes
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/donations", require("./routes/donationRoutes"));
app.use("/api/pickups", require("./routes/pickupRoutes"));
app.use("/api/admin", require("./routes/adminRoutes"));
app.use("/api/notifications", require("./routes/notificationRoutes"));

// 404 handler for unknown API routes
app.use("/api", (req, res) => {
  res.status(404).json({ message: "API route not found" });
});

// Central error handler
app.use((err, req, res, next) => {
  console.error("Server Error:", err);
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON request body" });
  }
  if (err.name === "ValidationError") {
    return res.status(400).json({ message: err.message });
  }
  if (err.code === 11000) {
    return res.status(409).json({ message: "Duplicate record already exists" });
  }
  const status = err.status || 500;
  const isDev = process.env.NODE_ENV === "development";
  const message =
    status >= 500 && !isDev
      ? "Internal server error"
      : err.message || "Internal server error";
  res.status(status).json({ message });
});

const PORT = process.env.PORT || 5000;

async function startServer() {
  if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
    console.error("Missing required environment variables: MONGO_URI and JWT_SECRET");
    process.exit(1);
  }

  try {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "foodrescue" });
    console.log("MongoDB Connected Successfully");

    const seedResult = await seedAdminUser();
    if (seedResult.created) {
      console.log(`Seeded admin account: ${seedResult.email}`);
    } else if (seedResult.skipped) {
      console.warn(`Admin seed skipped: ${seedResult.reason}`);
    }

    const expiryTask = startExpiryScheduler();
    const httpServer = http.createServer(app);
    attachSocketServer(httpServer);

    httpServer.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });

    let shuttingDown = false;
    async function shutdown(signal) {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`Received ${signal}, shutting down...`);

      if (expiryTask && typeof expiryTask.stop === "function") {
        expiryTask.stop();
      }

      await closeSocketServer();

      await new Promise((resolve) => {
        httpServer.close(() => resolve());
      });

      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
      process.exit(0);
    }

    process.once("SIGINT", () => {
      shutdown("SIGINT").catch((err) => {
        console.error("Shutdown error:", err);
        process.exit(1);
      });
    });

    process.once("SIGTERM", () => {
      shutdown("SIGTERM").catch((err) => {
        console.error("Shutdown error:", err);
        process.exit(1);
      });
    });
  } catch (err) {
    console.error("MongoDB Error:", err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = app;
