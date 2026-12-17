const mongoose = require("mongoose");
const FoodDonation = require("../models/FoodDonation");

const PICKUP_TRANSITIONS = {
  Pending: ["Assigned", "Rejected", "Cancelled"],
  Assigned: ["Accepted", "Pending", "Rejected", "Cancelled"],
  Accepted: ["Picked Up", "Rejected", "Cancelled"],
  "Picked Up": ["Delivered"],
  Delivered: ["Completed"],
  Completed: [],
  Rejected: [],
  Cancelled: []
};

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

function isExpiredDate(expiresAt) {
  return new Date(expiresAt) <= new Date();
}

function canTransitionPickup(currentStatus, nextStatus) {
  const allowed = PICKUP_TRANSITIONS[currentStatus] || [];
  return allowed.includes(nextStatus);
}

async function syncExpiredDonations() {
  await FoodDonation.updateMany(
    { status: "Available", expiresAt: { $lte: new Date() } },
    { $set: { status: "Expired" } }
  );
}

function formatUserResponse(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone || "",
    address: user.address || "",
    isApproved: Boolean(user.isApproved)
  };
}

module.exports = {
  isValidObjectId,
  isExpiredDate,
  canTransitionPickup,
  syncExpiredDonations,
  formatUserResponse
};
