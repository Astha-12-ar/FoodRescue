const FoodDonation = require("../models/FoodDonation");
const Pickup = require("../models/Pickup");
const {
  isValidObjectId,
  isExpiredDate,
  canTransitionPickup,
  syncExpiredDonations,
  expireFoodAndCancelOpenPickups
} = require("../utils/statusHelpers");
const { notifyAndEmit } = require("../utils/notifications");

function populatePickupQuery(query) {
  return query
    .populate("food")
    .populate("donor", "name phone address")
    .populate("ngo", "name email phone address")
    .populate("volunteer", "name phone email");
}

function populateVolunteerPickupQuery(query) {
  return query
    .populate("food")
    .populate("donor", "name phone address")
    .populate("ngo", "name phone address location")
    .populate("volunteer", "name phone email");
}

exports.requestPickup = async (req, res) => {
  const { foodId } = req.body || {};
  if (!isValidObjectId(foodId)) {
    return res.status(400).json({ message: "Valid foodId is required" });
  }

  await syncExpiredDonations();

  const reservedFood = await FoodDonation.findOneAndUpdate(
    {
      _id: foodId,
      status: "Available",
      expiresAt: { $gt: new Date() }
    },
    { $set: { status: "Reserved" } },
    { new: true }
  );

  if (!reservedFood) {
    const existing = await FoodDonation.findById(foodId);
    if (!existing) {
      return res.status(404).json({ message: "Food donation not found" });
    }
    if (isExpiredDate(existing.expiresAt)) {
      if (existing.status === "Available") {
        const expiredDonation = await FoodDonation.findOneAndUpdate(
          { _id: existing._id, status: "Available" },
          { $set: { status: "Expired" } },
          { returnDocument: "after" }
        );
        if (expiredDonation) {
          await expireFoodAndCancelOpenPickups(expiredDonation);
        }
      }
      return res.status(400).json({ message: "Expired food cannot be requested" });
    }
    return res.status(409).json({ message: "Food donation is no longer available" });
  }

  try {
    const created = await Pickup.create({
      food: reservedFood._id,
      donor: reservedFood.donor,
      ngo: req.user.id,
      volunteer: null,
      status: "Pending"
    });

    const pickup = await populatePickupQuery(Pickup.findById(created._id));

    await notifyAndEmit({
      userIds: [reservedFood.donor, req.user.id],
      includeAdmins: true,
      roleRooms: ["role:ngo"],
      type: "pickup_reserved",
      status: "Pending",
      message: `Food "${reservedFood.foodName}" was reserved for pickup`,
      relatedPickup: created._id,
      relatedDonation: reservedFood._id
    });

    res.status(201).json({ pickup });
  } catch (err) {
    await FoodDonation.findOneAndUpdate(
      { _id: reservedFood._id, status: "Reserved" },
      { $set: { status: "Available" } }
    );
    throw err;
  }
};

exports.getNgoPickups = async (req, res) => {
  const pickups = await populatePickupQuery(
    Pickup.find({ ngo: req.user.id }).sort({ createdAt: -1 })
  );
  res.json({ pickups });
};

exports.cancelNgoPickup = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup request not found" });
  }

  if (pickup.ngo.toString() !== req.user.id) {
    return res.status(403).json({ message: "You can only cancel your own pickup requests" });
  }

  if (!canTransitionPickup(pickup.status, "Cancelled")) {
    return res.status(400).json({
      message: "Pickup request can only be cancelled before pickup"
    });
  }

  pickup.status = "Cancelled";
  await pickup.save();

  const food = await FoodDonation.findById(pickup.food);
  if (food && food.status === "Reserved") {
    if (isExpiredDate(food.expiresAt)) {
      await expireFoodAndCancelOpenPickups(food);
    } else {
      food.status = "Available";
      await food.save();
    }
  }

  const updated = await populatePickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.volunteer],
    includeAdmins: true,
    roleRooms: ["role:ngo"],
    type: "pickup_cancelled",
    status: "Cancelled",
    message: `Pickup request cancelled for "${updated?.food?.foodName || "food donation"}"`,
    relatedPickup: pickup._id,
    relatedDonation: pickup.food
  });

  res.json({ message: "Pickup request cancelled", pickup: updated });
};

exports.confirmNgoReceipt = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup request not found" });
  }

  if (pickup.ngo.toString() !== req.user.id) {
    return res.status(403).json({ message: "You can only confirm your own deliveries" });
  }

  if (!canTransitionPickup(pickup.status, "Completed")) {
    return res.status(400).json({
      message: "Only Delivered pickups can be confirmed"
    });
  }

  const food = await FoodDonation.findById(pickup.food);
  if (!food) {
    return res.status(404).json({ message: "Associated food donation not found" });
  }

  if (food.status === "Expired" || isExpiredDate(food.expiresAt)) {
    await expireFoodAndCancelOpenPickups(food);
    if (!pickup.requiresAdminIntervention) {
      pickup.requiresAdminIntervention = true;
      pickup.interventionReason = "Food expired before completion";
      await pickup.save();
    }
    return res.status(400).json({
      message:
        "Expired food cannot be marked completed; flagged for admin intervention"
    });
  }

  pickup.status = "Completed";
  await pickup.save();

  const updated = await populatePickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.volunteer],
    includeAdmins: true,
    type: "pickup_completed",
    status: "Completed",
    message: `Delivery confirmed for "${updated?.food?.foodName || "food donation"}"`,
    relatedPickup: pickup._id,
    relatedDonation: pickup.food
  });

  res.json({ message: "Delivery receipt confirmed", pickup: updated });
};

exports.getVolunteerPickups = async (req, res) => {
  const pickups = await populateVolunteerPickupQuery(
    Pickup.find({ volunteer: req.user.id }).sort({ createdAt: -1 })
  );
  res.json({ pickups });
};

exports.acceptVolunteerTask = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup task not found" });
  }

  if (!pickup.volunteer || pickup.volunteer.toString() !== req.user.id) {
    return res.status(403).json({ message: "This task is not assigned to you" });
  }

  if (!canTransitionPickup(pickup.status, "Accepted")) {
    return res.status(400).json({ message: "Only Assigned tasks can be accepted" });
  }

  const food = await FoodDonation.findById(pickup.food);
  if (!food) {
    return res.status(404).json({ message: "Associated food donation not found" });
  }

  if (isExpiredDate(food.expiresAt)) {
    await expireFoodAndCancelOpenPickups(food);
    return res.status(400).json({ message: "Expired food cannot be picked up" });
  }

  pickup.status = "Accepted";
  await pickup.save();

  const updated = await populateVolunteerPickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.ngo],
    includeAdmins: true,
    type: "pickup_accepted",
    status: "Accepted",
    message: `Volunteer accepted pickup for "${food.foodName}"`,
    relatedPickup: pickup._id,
    relatedDonation: food._id
  });

  res.json({ message: "Task accepted", pickup: updated });
};

exports.declineVolunteerTask = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup task not found" });
  }

  if (!pickup.volunteer || pickup.volunteer.toString() !== req.user.id) {
    return res.status(403).json({ message: "This task is not assigned to you" });
  }

  if (!canTransitionPickup(pickup.status, "Pending")) {
    return res.status(400).json({ message: "Only Assigned tasks can be declined" });
  }

  pickup.status = "Pending";
  pickup.volunteer = null;
  await pickup.save();

  const foodDoc = await FoodDonation.findById(pickup.food).select("foodName");
  await notifyAndEmit({
    userIds: [pickup.donor, pickup.ngo],
    includeAdmins: true,
    type: "pickup_declined",
    status: "Pending",
    message: `Volunteer declined pickup for "${foodDoc?.foodName || "food donation"}"`,
    relatedPickup: pickup._id,
    relatedDonation: pickup.food
  });

  res.json({
    message: "Task declined and returned to Pending",
    pickup: {
      _id: pickup._id,
      status: pickup.status,
      volunteer: null
    }
  });
};

exports.markPickedUp = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup task not found" });
  }

  if (!pickup.volunteer || pickup.volunteer.toString() !== req.user.id) {
    return res.status(403).json({ message: "This task is not assigned to you" });
  }

  if (!canTransitionPickup(pickup.status, "Picked Up")) {
    return res.status(400).json({ message: "Task must be Accepted before marking Picked Up" });
  }

  const food = await FoodDonation.findById(pickup.food);
  if (!food) {
    return res.status(404).json({ message: "Associated food donation not found" });
  }

  if (isExpiredDate(food.expiresAt)) {
    await expireFoodAndCancelOpenPickups(food);
    return res.status(400).json({ message: "Expired food cannot be picked up" });
  }

  pickup.status = "Picked Up";
  await pickup.save();

  food.status = "Collected";
  await food.save();

  const updated = await populateVolunteerPickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.ngo],
    includeAdmins: true,
    type: "pickup_picked_up",
    status: "Picked Up",
    message: `"${food.foodName}" has been picked up`,
    relatedPickup: pickup._id,
    relatedDonation: food._id
  });

  res.json({ message: "Marked as Picked Up", pickup: updated });
};

exports.markDelivered = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup task not found" });
  }

  if (!pickup.volunteer || pickup.volunteer.toString() !== req.user.id) {
    return res.status(403).json({ message: "This task is not assigned to you" });
  }

  if (!canTransitionPickup(pickup.status, "Delivered")) {
    return res.status(400).json({ message: "Task must be Picked Up before marking Delivered" });
  }

  const food = await FoodDonation.findById(pickup.food);
  if (!food) {
    return res.status(404).json({ message: "Associated food donation not found" });
  }

  if (food.status === "Expired" || isExpiredDate(food.expiresAt)) {
    await expireFoodAndCancelOpenPickups(food);
    const flagged = await populateVolunteerPickupQuery(Pickup.findById(pickup._id));
    return res.status(400).json({
      message:
        "Expired food cannot be marked delivered; flagged for admin intervention",
      pickup: flagged
    });
  }

  pickup.status = "Delivered";
  await pickup.save();

  food.status = "Delivered";
  await food.save();

  const updated = await populateVolunteerPickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.ngo],
    includeAdmins: true,
    type: "pickup_delivered",
    status: "Delivered",
    message: `"${food.foodName}" has been delivered`,
    relatedPickup: pickup._id,
    relatedDonation: food._id
  });

  res.json({ message: "Marked as Delivered", pickup: updated });
};
