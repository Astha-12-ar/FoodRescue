/**
 * Converts a stored GeoJSON Point ({ type: "Point", coordinates: [longitude, latitude] })
 * into a Leaflet [latitude, longitude] tuple. Returns null when missing or invalid.
 */
export function geoJsonToLatLng(location) {
  if (
    !location ||
    location.type !== "Point" ||
    !Array.isArray(location.coordinates) ||
    location.coordinates.length !== 2
  ) {
    return null;
  }

  const [lng, lat] = location.coordinates;
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  return [lat, lng];
}

export function buildGeoJsonPoint(latitudeInput, longitudeInput) {
  const latStr = String(latitudeInput ?? "").trim();
  const lngStr = String(longitudeInput ?? "").trim();

  if (!latStr && !lngStr) {
    return { location: null };
  }

  if (!latStr || !lngStr) {
    return {
      error: "Please enter both latitude and longitude, or leave both blank."
    };
  }

  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { error: "Latitude must be a number between -90 and 90." };
  }

  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { error: "Longitude must be a number between -180 and 180." };
  }

  // GeoJSON Point coordinates are ordered [longitude, latitude]
  return {
    location: {
      type: "Point",
      coordinates: [lng, lat]
    }
  };
}

export function extractLatLng(location) {
  const latLng = geoJsonToLatLng(location);
  if (!latLng) {
    return { latitude: "", longitude: "" };
  }
  const [lat, lng] = latLng;
  return {
    latitude: String(lat),
    longitude: String(lng)
  };
}

export function formatCoordinates(location) {
  const latLng = geoJsonToLatLng(location);
  if (!latLng) return "";
  const [lat, lng] = latLng;
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

export function buildPickupMarkers(pickup) {
  const markers = [];
  const pickupPosition = geoJsonToLatLng(pickup?.food?.location);
  const dropPosition = geoJsonToLatLng(pickup?.ngo?.location);

  if (pickupPosition) {
    markers.push({
      id: `${pickup._id}-pickup`,
      position: pickupPosition,
      label: `Pickup: ${pickup.food?.foodName || "Food"} (${pickup.donor?.name || "Donor"})`
    });
  }

  if (dropPosition) {
    markers.push({
      id: `${pickup._id}-drop`,
      position: dropPosition,
      label: `Drop-off: ${pickup.ngo?.name || "NGO"}`
    });
  }

  return {
    markers,
    hasPickupPoint: Boolean(pickupPosition),
    hasDropPoint: Boolean(dropPosition)
  };
}
