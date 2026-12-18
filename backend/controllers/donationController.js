const FoodDonation = require("../models/FoodDonation");
const User = require("../models/User");
const {
  isValidObjectId,
  isExpiredDate,
  syncExpiredDonations,
  expireFoodAndCancelOpenPickups
} = require("../utils/statusHelpers");
const {
  calculatePriority,
  getPriorityLevel,
  calculateMatchScore
} = require("../utils/priority");
const { parseLocationInput } = require("../utils/location");
const { notifyAndEmit } = require("../utils/notifications");

const DEFAULT_MAX_DISTANCE_METERS = 10000;
const MAX_DISTANCE_LIMIT_METERS = 100000;
const DEFAULT_NEARBY_LIMIT = 20;
const MAX_NEARBY_LIMIT = 50;

function parsePositiveQueryNumber(
  raw,
  { defaultValue, maxValue, integerOnly = false, fieldName }
) {
  if (raw === undefined) {
    return { value: defaultValue };
  }
  if (typeof raw !== "string") {
    return { error: `${fieldName} must be a valid number` };
  }
  if (raw === "" || /\s/.test(raw)) {
    return {
      error: `${fieldName} must be a valid number without whitespace`
    };
  }
  const parsed = Number(raw);
  if (
    !Number.isFinite(parsed) ||
    parsed <= 0 ||
    (integerOnly && !Number.isInteger(parsed))
  ) {
    return {
      error: integerOnly
        ? `${fieldName} must be a positive integer`
        : `${fieldName} must be a positive number`
    };
  }
  return { value: Math.min(parsed, maxValue) };
}

function buildPriorityScoreExpr(now) {
  const hoursRemainingExpr = {
    $divide: [{ $subtract: ["$expiresAt", now] }, 3600000]
  };
  const urgencyScoreExpr = {
    $cond: [
      { $lte: [hoursRemainingExpr, 0] },
      100,
      { $divide: [100, { $add: [1, hoursRemainingExpr] }] }
    ]
  };
  const quantityBoostExpr = {
    $min: [
      10,
      {
        $multiply: [
          { $ln: { $add: [1, { $max: [0, "$quantity"] }] } },
          2
        ]
      }
    ]
  };
  return { $add: [urgencyScoreExpr, quantityBoostExpr] };
}

function buildDonorLookupStages(includeDistanceMeters) {
  return [
    {
      $lookup: {
        from: "users",
        localField: "donor",
        foreignField: "_id",
        as: "donorDoc"
      }
    },
    {
      $unwind: {
        path: "$donorDoc",
        preserveNullAndEmptyArrays: true
      }
    },
    {
      $project: {
        foodName: 1,
        quantity: 1,
        unit: 1,
        address: 1,
        expiresAt: 1,
        status: 1,
        location: 1,
        createdAt: 1,
        updatedAt: 1,
        ...(includeDistanceMeters ? { distanceMeters: 1 } : {}),
        donor: {
          _id: "$donorDoc._id",
          name: "$donorDoc.name",
          phone: "$donorDoc.phone",
          address: "$donorDoc.address"
        }
      }
    }
  ];
}

function validateDonationInput(body) {
  const { foodName, quantity, unit, address, expiresAt, location } = body || {};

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

  const locationResult = parseLocationInput(location);
  if (locationResult.error) {
    return { error: locationResult.error };
  }

  return {
    hasLocation: locationResult.provided,
    data: {
      foodName: foodName.trim(),
      quantity: parsedQuantity,
      unit: unit.trim(),
      address: address.trim(),
      expiresAt: parsedDate,
      ...(locationResult.value ? { location: locationResult.value } : {})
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

  await notifyAndEmit({
    roleRooms: ["role:ngo"],
    type: "donation_created",
    status: "Available",
    message: `New food donation posted: "${donation.foodName}"`,
    relatedDonation: donation._id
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
      const expiredDonation = await FoodDonation.findOneAndUpdate(
        { _id: donation._id, status: "Available" },
        { $set: { status: "Expired" } },
        { returnDocument: "after" }
      );
      if (expiredDonation) {
        await expireFoodAndCancelOpenPickups(expiredDonation);
      }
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
  if (validation.hasLocation && !validation.data.location) {
    donation.location = undefined;
  }
  await donation.save();

  await notifyAndEmit({
    roleRooms: ["role:ngo"],
    type: "donation_updated",
    status: donation.status,
    message: `Food donation updated: "${donation.foodName}"`,
    relatedDonation: donation._id
  });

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
      const expiredDonation = await FoodDonation.findOneAndUpdate(
        { _id: donation._id, status: "Available" },
        { $set: { status: "Expired" } },
        { returnDocument: "after" }
      );
      if (expiredDonation) {
        await expireFoodAndCancelOpenPickups(expiredDonation);
      }
    }
    return res.status(400).json({ message: "Expired donations cannot be cancelled" });
  }

  if (donation.status !== "Available") {
    return res.status(400).json({ message: "Only Available donations can be cancelled" });
  }

  donation.status = "Cancelled";
  await donation.save();

  await notifyAndEmit({
    roleRooms: ["role:ngo"],
    type: "donation_cancelled",
    status: "Cancelled",
    message: `Food donation cancelled: "${donation.foodName}"`,
    relatedDonation: donation._id
  });

  res.json({ message: "Donation cancelled", donation });
};

exports.getAvailableDonations = async (req, res) => {
  await syncExpiredDonations();
  const now = new Date();
  const rawDonations = await FoodDonation.find({
    status: "Available",
    expiresAt: { $gt: now }
  }).populate("donor", "name phone address");

  const donations = rawDonations
    .map((doc) => {
      const obj = doc.toObject();
      const priorityScore = calculatePriority(obj, now);
      return {
        ...obj,
        priorityScore,
        priorityLevel: getPriorityLevel(priorityScore)
      };
    })
    .sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) {
        return b.priorityScore - a.priorityScore;
      }
      return new Date(a.expiresAt) - new Date(b.expiresAt);
    });

  res.json({ donations });
};

exports.getNearbyDonations = async (req, res) => {
  const bracketKey = Object.keys(req.query).find(
    (key) => key.includes("[") || key.includes("]")
  );
  if (bracketKey) {
    return res
      .status(400)
      .json({ message: `Invalid query parameter: ${bracketKey}` });
  }

  if (req.query.radius !== undefined) {
    const radiusCheck = parsePositiveQueryNumber(req.query.radius, {
      defaultValue: DEFAULT_MAX_DISTANCE_METERS,
      maxValue: MAX_DISTANCE_LIMIT_METERS,
      fieldName: "radius"
    });
    if (radiusCheck.error) {
      return res.status(400).json({ message: radiusCheck.error });
    }
  }

  const maxDistResult = parsePositiveQueryNumber(req.query.maxDistance, {
    defaultValue: DEFAULT_MAX_DISTANCE_METERS,
    maxValue: MAX_DISTANCE_LIMIT_METERS,
    fieldName: "maxDistance"
  });
  if (maxDistResult.error) {
    return res.status(400).json({ message: maxDistResult.error });
  }

  const limitResult = parsePositiveQueryNumber(req.query.limit, {
    defaultValue: DEFAULT_NEARBY_LIMIT,
    maxValue: MAX_NEARBY_LIMIT,
    integerOnly: true,
    fieldName: "limit"
  });
  if (limitResult.error) {
    return res.status(400).json({ message: limitResult.error });
  }

  const maxDistanceMeters = maxDistResult.value;
  const limit = limitResult.value;

  await syncExpiredDonations();
  const now = new Date();
  const ngo = await User.findById(req.user.id).select("location");
  const hasNgoLocation = Boolean(
    ngo &&
      ngo.location &&
      ngo.location.type === "Point" &&
      Array.isArray(ngo.location.coordinates) &&
      ngo.location.coordinates.length === 2
  );

  const priorityScoreExpr = buildPriorityScoreExpr(now);

  if (!hasNgoLocation) {
    const rawDonations = await FoodDonation.aggregate([
      {
        $match: {
          status: "Available",
          expiresAt: { $gt: now }
        }
      },
      {
        $addFields: {
          dbPriorityScore: priorityScoreExpr
        }
      },
      {
        $sort: {
          dbPriorityScore: -1,
          expiresAt: 1
        }
      },
      {
        $limit: limit
      },
      ...buildDonorLookupStages(false)
    ]);

    const donations = rawDonations.map((doc) => {
      const priorityScore = calculatePriority(doc, now);
      return {
        ...doc,
        priorityScore,
        priorityLevel: getPriorityLevel(priorityScore),
        distanceKm: null,
        matchScore: priorityScore
      };
    });

    return res.json({
      donations,
      meta: { hasNgoLocation: false, maxDistanceMeters, limit }
    });
  }

  const distanceScoreExpr = {
    $divide: [100, { $add: [1, { $divide: ["$distanceMeters", 1000] }] }]
  };

  const rawMatches = await FoodDonation.aggregate([
    {
      $geoNear: {
        near: {
          type: "Point",
          coordinates: ngo.location.coordinates
        },
        key: "location",
        distanceField: "distanceMeters",
        maxDistance: maxDistanceMeters,
        spherical: true,
        query: {
          status: "Available",
          expiresAt: { $gt: now },
          "location.type": "Point"
        }
      }
    },
    {
      $addFields: {
        dbMatchScore: { $add: [priorityScoreExpr, distanceScoreExpr] }
      }
    },
    {
      $sort: {
        dbMatchScore: -1,
        distanceMeters: 1,
        expiresAt: 1
      }
    },
    {
      $limit: limit
    },
    ...buildDonorLookupStages(true)
  ]);

  const donations = rawMatches.map((doc) => {
    const distanceKm = Number((doc.distanceMeters / 1000).toFixed(2));
    const priorityScore = calculatePriority(doc, now);
    const matchScore = calculateMatchScore(doc, distanceKm, now);
    return {
      ...doc,
      distanceKm,
      priorityScore,
      priorityLevel: getPriorityLevel(priorityScore),
      matchScore
    };
  });

  return res.json({
    donations,
    meta: { hasNgoLocation: true, maxDistanceMeters, limit }
  });
};
