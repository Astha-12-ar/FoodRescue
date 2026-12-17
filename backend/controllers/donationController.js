const FoodDonation = require("../models/FoodDonation");
const {
  isValidObjectId,
  isExpiredDate,
  syncExpiredDonations
} = require("../utils/statusHelpers");

function validateDonationInput(body) {
  const { foodName, quantity, unit, address, expiresAt } = body || {};

  if (typeof foodName !== "string" || !foodName.trim()) {
    return { error: "Food name is required" };
  }

  const parsedQuantity = Number(quantity);
  if (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0) {
    return { error: "Quantity must be a positive number" };
  }

  if (typeof unit !== "string" || !unit.trim()) {
    return { error: "Unit is required (for example: kg, meals, boxes)" };
  }

  if (typeof address !== "string" || !address.trim()) {
    return { error: "Pickup address is required" };
  }

  const parsedDate = new Date(expiresAt);
  if (!expiresAt || Number.isNaN(parsedDate.getTime())) {
    return { error: "A valid expiry date and time is required" };
  }

  if (parsedDate <= new Date()) {
    return { error: "Expiry date and time must be in the future" };
  }

  return {
    data: {
      foodName: foodName.trim(),
      quantity: parsedQuantity,
      unit: unit.trim(),
      address: address.trim(),
      expiresAt: parsedDate
    }
  };
}

exports.createDonation = async (req, res) => {
  const validation = validateDonationInput(req.body);
  if (validation.error) {
    return res.status(400).json({ message: validation.error });
  }

  const donation = await FoodDonation.create({
    ...validation.data,
    donor: req.user.id,
    status: "Available"
  });

  res.status(201).json({ donation });
};

exports.getMyDonations = async (req, res) => {
  await syncExpiredDonations();
  const donations = await FoodDonation.find({ donor: req.user.id }).sort({
    createdAt: -1
  });
  res.json({ donations });
};

exports.updateDonation = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid donation ID" });
  }

  await syncExpiredDonations();
  const donation = await FoodDonation.findById(id);
  if (!donation) {
    return res.status(404).json({ message: "Food donation not found" });
  }

  if (donation.donor.toString() !== req.user.id) {
    return res.status(403).json({ message: "You can only edit your own donations" });
  }

  if (isExpiredDate(donation.expiresAt)) {
    if (donation.status === "Available") {
      donation.status = "Expired";
      await donation.save();
    }
    return res.status(400).json({ message: "Expired donations cannot be edited" });
  }

  if (donation.status !== "Available") {
    return res.status(400).json({ message: "Only Available donations can be edited" });
  }

  const validation = validateDonationInput(req.body);
  if (validation.error) {
    return res.status(400).json({ message: validation.error });
  }

  Object.assign(donation, validation.data);
  await donation.save();

  res.json({ donation });
};

exports.cancelDonation = async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ message: "Invalid donation ID" });
  }

  await syncExpiredDonations();
  const donation = await FoodDonation.findById(id);
  if (!donation) {
    return res.status(404).json({ message: "Food donation not found" });
  }

  if (donation.donor.toString() !== req.user.id) {
    return res.status(403).json({ message: "You can only cancel your own donations" });
  }

  if (isExpiredDate(donation.expiresAt)) {
    if (donation.status === "Available") {
      donation.status = "Expired";
      await donation.save();
    }
    return res.status(400).json({ message: "Expired donations cannot be cancelled" });
  }

  if (donation.status !== "Available") {
    return res.status(400).json({ message: "Only Available donations can be cancelled" });
  }

  donation.status = "Cancelled";
  await donation.save();

  res.json({ message: "Donation cancelled", donation });
};

exports.getAvailableDonations = async (req, res) => {
  await syncExpiredDonations();
  const donations = await FoodDonation.find({
    status: "Available",
    expiresAt: { $gt: new Date() }
  })
    .populate("donor", "name phone address")
    .sort({ expiresAt: 1 });

  res.json({ donations });
};
