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
  if (
    !location ||
    location.type !== "Point" ||
    !Array.isArray(location.coordinates) ||
    location.coordinates.length !== 2
  ) {
    return { latitude: "", longitude: "" };
  }

  const [lng, lat] = location.coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { latitude: "", longitude: "" };
  }

  return {
    latitude: String(lat),
    longitude: String(lng)
  };
}

export function formatCoordinates(location) {
  const { latitude, longitude } = extractLatLng(location);
  if (!latitude || !longitude) return "";
  return `${Number(latitude).toFixed(4)}, ${Number(longitude).toFixed(4)}`;
}
