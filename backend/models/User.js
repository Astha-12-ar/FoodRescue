const mongoose = require("mongoose");
const { geoPointSchema } = require("../utils/location");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    passwordHash: {
      type: String,
      required: true
    },
    role: {
      type: String,
      enum: ["donor", "ngo", "volunteer", "admin"],
      required: true
    },
    phone: {
      type: String,
      trim: true,
      default: ""
    },
    address: {
      type: String,
      trim: true,
      default: ""
    },
    isApproved: {
      type: Boolean,
      required: true,
      default: true
    },
    location: {
      type: geoPointSchema,
      default: undefined
    }
  },
  { timestamps: true }
);

userSchema.index({ location: "2dsphere" }, { sparse: true });

module.exports = mongoose.model("User", userSchema);
