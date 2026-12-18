const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    type: {
      type: String,
      required: true,
      trim: true
    },
    message: {
      type: String,
      required: true,
      trim: true
    },
    relatedPickup: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Pickup",
      default: null
    },
    relatedDonation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "FoodDonation",
      default: null
    },
    read: {
      type: Boolean,
      required: true,
      default: false
    }
  },
  { timestamps: true }
);

notificationSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("Notification", notificationSchema);
