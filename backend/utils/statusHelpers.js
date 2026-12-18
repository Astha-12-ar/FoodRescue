const mongoose = require("mongoose");
const FoodDonation = require("../models/FoodDonation");
const Pickup = require("../models/Pickup");

const OPEN_PICKUP_STATUSES = ["Pending", "Assigned", "Accepted"];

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

async function expireFoodAndCancelOpenPickups(food, reason = "Food expired") {
  if (food.status !== "Expired") {
    food.status = "Expired";
    await food.save();
  }

  await Pickup.updateMany(
    {
      food: food._id,
      status: { $in: OPEN_PICKUP_STATUSES }
    },
    {
      $set: {
        status: "Cancelled",
        cancellationReason: reason
      }
    }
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
    isApproved: Boolean(user.isApproved),
    location: user.location?.coordinates ? user.location : null
  };
}

module.exports = {
  isValidObjectId,
  isExpiredDate,
  canTransitionPickup,
  syncExpiredDonations,
  expireFoodAndCancelOpenPickups,
  formatUserResponse
};
