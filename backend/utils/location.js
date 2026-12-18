const mongoose = require("mongoose");

function isValidLongitude(lng) {
  return typeof lng === "number" && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function isValidLatitude(lat) {
  return typeof lat === "number" && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

function isValidGeoCoordinates(coords) {
  if (!Array.isArray(coords) || coords.length !== 2) {
    return false;
  }
  const [longitude, latitude] = coords;
  return isValidLongitude(longitude) && isValidLatitude(latitude);
}

const geoPointSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["Point"],
      required: true
    },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: isValidGeoCoordinates,
        message:
          "Coordinates must be [longitude, latitude] with longitude -180..180 and latitude -90..90"
      }
    }
  },
  { _id: false }
);

function parseLocationInput(location) {
  if (location === undefined) {
    return { provided: false, value: undefined };
  }
  if (location === null) {
    return { provided: true, value: undefined };
  }
  if (typeof location !== "object" || Array.isArray(location)) {
    return { error: "Location must be a GeoJSON Point object" };
  }
  if (location.type !== "Point") {
    return { error: 'Location type must be "Point"' };
  }
  if (!isValidGeoCoordinates(location.coordinates)) {
    return {
      error:
        "Location coordinates must be [longitude, latitude] with longitude between -180 and 180 and latitude between -90 and 90"
    };
  }

  const [longitude, latitude] = location.coordinates;
  return {
    provided: true,
    value: {
      type: "Point",
      coordinates: [longitude, latitude]
    }
  };
}

module.exports = {
  geoPointSchema,
  isValidGeoCoordinates,
  parseLocationInput
};
