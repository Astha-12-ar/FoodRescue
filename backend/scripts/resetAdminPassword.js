require("dotenv").config();

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");

async function resetAdminPassword() {
  try {
    const password = process.env.ADMIN_PASSWORD;

    if (!password || password.length < 12) {
      throw new Error("Set a strong ADMIN_PASSWORD in .env");
    }

    await mongoose.connect(process.env.MONGO_URI);

    const passwordHash = await bcrypt.hash(password, 10);

    const admin = await User.findOneAndUpdate(
      { email: "admin@foodrescue.com", role: "admin" },
      { $set: { passwordHash } },
      { new: true }
    );

    if (!admin) {
      throw new Error("Admin account not found");
    }

    console.log("Admin password reset successfully");
    console.log("Admin email:", admin.email);

  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

resetAdminPassword();