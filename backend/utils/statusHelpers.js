const mongoose = require("mongoose");
const FoodDonation = require("../models/FoodDonation");
const Pickup = require("../models/Pickup");
const { notifyAndEmit } = require("./notifications");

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
  const now = new Date();
  while (true) {
    const expiredDonation = await FoodDonation.findOneAndUpdate(
      { status: "Available", expiresAt: { $lte: now } },
      { $set: { status: "Expired" } },
      { new: true }
    );
    if (!expiredDonation) {
      break;
    }
    try {
      await expireFoodAndCancelOpenPickups(expiredDonation);
    } catch (err) {
      console.error(
        `Failed to finalize expired donation ${expiredDonation._id}:`,
        err
      );
    }
  }
}

async function expireFoodAndCancelOpenPickups(food, reason = "Food expired") {
  if (food.status !== "Expired") {
    food.status = "Expired";
    await food.save();
  }

  const openPickups = await Pickup.find({
    food: food._id,
    status: { $in: OPEN_PICKUP_STATUSES }
  }).select("_id ngo volunteer");

  if (openPickups.length > 0) {
    await Pickup.updateMany(
      {
        _id: { $in: openPickups.map((p) => p._id) }
      },
      {
        $set: {
          status: "Cancelled",
          cancellationReason: reason
        }
      }
    );
  }

  const affectedUsers = [food.donor];
  for (const pickup of openPickups) {
    if (pickup.ngo) affectedUsers.push(pickup.ngo);
    if (pickup.volunteer) affectedUsers.push(pickup.volunteer);
  }

  await notifyAndEmit({
    userIds: affectedUsers,
    includeAdmins: true,
    roleRooms: ["role:admin"],
    type: "donation_expired",
    status: "Expired",
    message:
      openPickups.length > 0
        ? `"${food.foodName}" expired and its open pickup was cancelled`
        : `"${food.foodName}" has expired`,
    relatedPickup: openPickups[0]?._id || null,
    relatedDonation: food._id
  });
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
