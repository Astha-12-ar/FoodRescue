const mongoose = require("mongoose");

const PICKUP_STATUSES = [
  "Pending",
  "Assigned",
  "Accepted",
  "Picked Up",
  "Delivered",
  "Completed",
  "Rejected",
  "Cancelled"
];

const pickupSchema = new mongoose.Schema(
  {
    food: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "FoodDonation",
      required: true
    },
    donor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    ngo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    volunteer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },
    status: {
      type: String,
      enum: PICKUP_STATUSES,
      required: true,
      default: "Pending"
    },
    cancellationReason: {
      type: String,
      trim: true,
      default: ""
    },
    requiresAdminIntervention: {
      type: Boolean,
      default: false
    },
    interventionReason: {
      type: String,
      trim: true,
      default: ""
    }
  },
  { timestamps: true }
);

pickupSchema.index({ ngo: 1, createdAt: -1 });
pickupSchema.index({ volunteer: 1, createdAt: -1 });

pickupSchema.statics.STATUSES = PICKUP_STATUSES;

module.exports = mongoose.model("Pickup", pickupSchema);
