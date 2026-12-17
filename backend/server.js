const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
require("dotenv").config();

const { seedAdminUser } = require("./utils/seedAdmin");

const app = express();

app.use(cors());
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
  res.status(err.status || 500).json({
    message: err.message || "Internal server error"
  });
});

const PORT = process.env.PORT || 5000;

if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
  console.error("Missing required environment variables: MONGO_URI and JWT_SECRET");
  process.exit(1);
}

mongoose
  .connect(process.env.MONGO_URI, { dbName: "foodrescue" })
  .then(async () => {
    console.log("MongoDB Connected Successfully");

    const seedResult = await seedAdminUser();
    if (seedResult.created) {
      console.log(`Seeded admin account: ${seedResult.email}`);
    } else if (seedResult.skipped) {
      console.warn(`Admin seed skipped: ${seedResult.reason}`);
    }

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("MongoDB Error:", err.message);
    process.exit(1);
  });
