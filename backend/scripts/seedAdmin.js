require("dotenv").config();
const mongoose = require("mongoose");
const { seedAdminUser } = require("../utils/seedAdmin");

async function run() {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is required");
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: "foodrescue" });
  const result = await seedAdminUser();

  if (result.skipped) {
    console.error(`Admin seed skipped: ${result.reason}`);
    await mongoose.disconnect();
    process.exit(1);
  }

  if (result.created) {
    console.log(`Seeded admin account: ${result.email}`);
  } else {
    console.log(`Admin account already exists: ${result.email}`);
  }

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error("Failed to seed admin:", err.message);
  process.exit(1);
});
