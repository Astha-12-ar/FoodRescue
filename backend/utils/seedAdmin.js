const bcrypt = require("bcryptjs");
const User = require("../models/User");

const DEFAULT_ADMIN_EMAIL = "admin@foodrescue.com";

async function seedAdminUser() {
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminEmail = (process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).toLowerCase().trim();

  if (!adminPassword || typeof adminPassword !== "string" || adminPassword.length < 8) {
    return {
      created: false,
      skipped: true,
      reason: "ADMIN_PASSWORD is not set (or under 8 characters)"
    };
  }

  const existingAdmin = await User.findOne({ role: "admin" });
  if (existingAdmin) {
    return { created: false, skipped: false, email: existingAdmin.email };
  }

  const passwordHash = await bcrypt.hash(adminPassword, 10);
  const admin = await User.create({
    name: "FoodRescue Admin",
    email: adminEmail,
    passwordHash,
    role: "admin",
    phone: "",
    address: "",
    isApproved: true
  });

  return { created: true, skipped: false, email: admin.email };
}

module.exports = { seedAdminUser, DEFAULT_ADMIN_EMAIL };
