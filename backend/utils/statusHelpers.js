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
      { returnDocument: "after" }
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

  const inTransitPickups = await Pickup.find({
    food: food._id,
    status: "Picked Up"
  }).select("_id ngo volunteer requiresAdminIntervention");

  const unflaggedInTransitIds = inTransitPickups
    .filter((p) => p.requiresAdminIntervention !== true)
    .map((p) => p._id);

  if (unflaggedInTransitIds.length > 0) {
    await Pickup.updateMany(
      { _id: { $in: unflaggedInTransitIds } },
      {
        $set: {
          requiresAdminIntervention: true,
          interventionReason: "Food expired in transit"
        }
      }
    );
  }

  const claimedNotification = await FoodDonation.findOneAndUpdate(
    { _id: food._id, expiryNotified: { $ne: true } },
    { $set: { expiryNotified: true } },
    { returnDocument: "after" }
  );
  if (!claimedNotification) {
    return;
  }

  const affectedUsers = [food.donor];
  for (const pickup of openPickups) {
    if (pickup.ngo) affectedUsers.push(pickup.ngo);
    if (pickup.volunteer) affectedUsers.push(pickup.volunteer);
  }
  for (const pickup of inTransitPickups) {
    if (pickup.ngo) affectedUsers.push(pickup.ngo);
    if (pickup.volunteer) affectedUsers.push(pickup.volunteer);
  }

  const hasInTransit = inTransitPickups.length > 0;
  let message = `"${food.foodName}" has expired`;
  if (hasInTransit) {
    message = `"${food.foodName}" expired while in transit and requires admin intervention`;
  } else if (openPickups.length > 0) {
    message = `"${food.foodName}" expired and its open pickup was cancelled`;
  }

  await notifyAndEmit({
    userIds: affectedUsers,
    includeAdmins: true,
    roleRooms: ["role:admin"],
    type: hasInTransit ? "donation_expired_in_transit" : "donation_expired",
    status: "Expired",
    message,
    relatedPickup: inTransitPickups[0]?._id || openPickups[0]?._id || null,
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
