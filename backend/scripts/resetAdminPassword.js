require("dotenv").config();

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const {
  DEFAULT_ADMIN_EMAIL,
  MIN_ADMIN_PASSWORD_LENGTH
} = require("../utils/seedAdmin");

async function resetAdminPassword() {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is required");
    }

    const password = process.env.ADMIN_PASSWORD;
    if (!password || password.length < MIN_ADMIN_PASSWORD_LENGTH) {
      throw new Error(
        `Set ADMIN_PASSWORD in .env (minimum ${MIN_ADMIN_PASSWORD_LENGTH} characters)`
      );
    }

    const adminEmail = (process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL)
      .toLowerCase()
      .trim();

    await mongoose.connect(process.env.MONGO_URI, { dbName: "foodrescue" });

    const passwordHash = await bcrypt.hash(password, 10);

    const admin = await User.findOneAndUpdate(
      { email: adminEmail, role: "admin" },
      { $set: { passwordHash } },
      { returnDocument: "after" }
    );

    if (!admin) {
      throw new Error(`Admin account not found for ${adminEmail}`);
    }

    console.log("Admin password reset successfully");
    console.log("Admin email:", admin.email);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

resetAdminPassword();