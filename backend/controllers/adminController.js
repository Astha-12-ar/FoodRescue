const User = require("../models/User");
const FoodDonation = require("../models/FoodDonation");
const Pickup = require("../models/Pickup");
const {
  isValidObjectId,
  isExpiredDate,
  canTransitionPickup,
  syncExpiredDonations,
  expireFoodAndCancelOpenPickups,
  formatUserResponse
} = require("../utils/statusHelpers");
const { notifyAndEmit } = require("../utils/notifications");

exports.getNgos = async (req, res) => {
  const ngos = await User.find({ role: "ngo" })
    .select("-passwordHash")
    .sort({ isApproved: 1, createdAt: -1 });

  res.json({ ngos: ngos.map(formatUserResponse) });
};

exports.approveNgo = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid NGO ID" });
  }

  const ngo = await User.findById(id).select("-passwordHash");
  if (!ngo || ngo.role !== "ngo") {
    return res.status(404).json({ message: "NGO account not found" });
  }

  ngo.isApproved = true;
  await ngo.save();

  await notifyAndEmit({
    userIds: [ngo._id],
    type: "ngo_approved",
    status: "Approved",
    message: "Your NGO account has been approved by an administrator."
  });

  res.json({
    message: "NGO approved successfully",
    ngo: formatUserResponse(ngo)
  });
};

exports.getVolunteers = async (req, res) => {
  const volunteers = await User.find({ role: "volunteer" })
    .select("-passwordHash")
    .sort({ name: 1 });

  res.json({ volunteers: volunteers.map(formatUserResponse) });
};

exports.getAllDonations = async (req, res) => {
  await syncExpiredDonations();
  const donations = await FoodDonation.find()
    .populate("donor", "name email phone address")
    .sort({ createdAt: -1 });

  res.json({ donations });
};

function populateAdminPickupQuery(query) {
  return query
    .populate("food")
    .populate("donor", "name phone address")
    .populate("ngo", "name email phone address isApproved location")
    .populate("volunteer", "name email phone");
}

exports.getAllPickups = async (req, res) => {
  const pickups = await populateAdminPickupQuery(
    Pickup.find().sort({ createdAt: -1 })
  );

  res.json({ pickups });
};

exports.assignVolunteer = async (req, res) => {
  const { id } = req.params;
  const { volunteerId } = req.body || {};

  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }
  if (!isValidObjectId(volunteerId)) {
    return res.status(400).json({ message: "Valid volunteerId is required" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup request not found" });
  }

  if (!canTransitionPickup(pickup.status, "Assigned")) {
    return res.status(400).json({
      message: "Volunteer can only be assigned when pickup is Pending"
    });
  }

  const food = await FoodDonation.findById(pickup.food);
  if (!food) {
    return res.status(404).json({ message: "Associated food donation not found" });
  }

  if (isExpiredDate(food.expiresAt)) {
    await expireFoodAndCancelOpenPickups(food);
    return res.status(400).json({
      message: "Cannot assign volunteer because the food has expired"
    });
  }

  const volunteer = await User.findById(volunteerId).select("-passwordHash");
  if (!volunteer || volunteer.role !== "volunteer") {
    return res.status(400).json({ message: "Selected user is not a valid volunteer" });
  }

  pickup.volunteer = volunteer._id;
  pickup.status = "Assigned";
  await pickup.save();

  const updated = await populateAdminPickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.ngo, volunteer._id],
    type: "pickup_assigned",
    status: "Assigned",
    message: `Volunteer assigned for "${food.foodName}"`,
    relatedPickup: pickup._id,
    relatedDonation: food._id
  });

  res.json({ message: "Volunteer assigned", pickup: updated });
};

exports.rejectPickup = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup request not found" });
  }

  if (!canTransitionPickup(pickup.status, "Rejected")) {
    return res.status(400).json({
      message: "Pickup request cannot be rejected at its current stage"
    });
  }

  pickup.status = "Rejected";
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

  const updated = await populateAdminPickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.ngo, pickup.volunteer],
    roleRooms: ["role:ngo"],
    type: "pickup_rejected",
    status: "Rejected",
    message: `Pickup request rejected for "${food?.foodName || "food donation"}"`,
    relatedPickup: pickup._id,
    relatedDonation: pickup.food
  });

  res.json({ message: "Pickup request rejected", pickup: updated });
};

exports.resolveExpiredPickup = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid pickup ID" });
  }

  const pickup = await Pickup.findById(id);
  if (!pickup) {
    return res.status(404).json({ message: "Pickup request not found" });
  }

  const terminalStatuses = ["Completed", "Rejected", "Cancelled"];
  if (terminalStatuses.includes(pickup.status)) {
    return res.status(400).json({ message: "Pickup is already finalized" });
  }

  const food = await FoodDonation.findById(pickup.food);
  if (!food) {
    return res.status(404).json({ message: "Associated food donation not found" });
  }

  const isExpiredOrFlagged =
    Boolean(pickup.requiresAdminIntervention) ||
    food.status === "Expired" ||
    isExpiredDate(food.expiresAt);

  if (!isExpiredOrFlagged) {
    return res.status(400).json({
      message: "Only flagged or expired in-transit pickups can be resolved here"
    });
  }

  if (food.status !== "Expired" || !food.expiryNotified) {
    food.status = "Expired";
    food.expiryNotified = true;
    await food.save();
  }

  pickup.status = "Cancelled";
  pickup.cancellationReason = "Food expired in transit (admin intervention)";
  pickup.requiresAdminIntervention = false;
  await pickup.save();

  const updated = await populateAdminPickupQuery(Pickup.findById(pickup._id));

  await notifyAndEmit({
    userIds: [pickup.donor, pickup.ngo, pickup.volunteer],
    type: "pickup_cancelled",
    status: "Cancelled",
    message: `Expired in-transit pickup closed by admin for "${food.foodName}"`,
    relatedPickup: pickup._id,
    relatedDonation: food._id
  });

  res.json({ message: "Expired in-transit pickup closed", pickup: updated });
};
