const mongoose = require("mongoose");
const { geoPointSchema } = require("../utils/location");

const DONATION_STATUSES = [
  "Available",
  "Reserved",
  "Collected",
  "Delivered",
  "Cancelled",
  "Expired"
];

const foodDonationSchema = new mongoose.Schema(
  {
    donor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    foodName: {
      type: String,
      required: true,
      trim: true
    },
    quantity: {
      type: Number,
      required: true,
      min: 0.01
    },
    unit: {
      type: String,
      required: true,
      trim: true
    },
    address: {
      type: String,
      required: true,
      trim: true
    },
    expiresAt: {
      type: Date,
      required: true
    },
    status: {
      type: String,
      enum: DONATION_STATUSES,
      required: true,
      default: "Available"
    },
    location: {
      type: geoPointSchema,
      default: undefined
    },
    expiryWarningSent: {
      type: Boolean,
      default: false
    },
    expiryNotified: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

foodDonationSchema.index({ status: 1, expiresAt: 1 });
foodDonationSchema.index({ donor: 1, createdAt: -1 });
foodDonationSchema.index({ location: "2dsphere" }, { sparse: true });

foodDonationSchema.statics.STATUSES = DONATION_STATUSES;

module.exports = mongoose.model("FoodDonation", foodDonationSchema);
