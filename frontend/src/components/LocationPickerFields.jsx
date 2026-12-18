import { useEffect, useRef, useState } from "react";

export default function LocationPickerFields({
  idPrefix = "loc",
  label = "Location coordinates (optional)",
  latitude,
  longitude,
  onChange,
  disabled = false
}) {
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function handleUseCurrentLocation() {
    if (locating || disabled) return;
    setGeoError("");

    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoError(
        "Browser geolocation is not supported. Please enter latitude and longitude manually."
      );
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!mountedRef.current) return;
        const lat = Number(position.coords.latitude.toFixed(6));
        const lng = Number(position.coords.longitude.toFixed(6));
        onChange({
          latitude: String(lat),
          longitude: String(lng)
        });
        setLocating(false);
      },
      (err) => {
        if (!mountedRef.current) return;
        let message = "Unable to retrieve your current location.";
        if (err.code === 1) {
          message =
            "Location permission was denied. You can enter coordinates manually below.";
        } else if (err.code === 2) {
          message =
            "Location information is unavailable right now. Please enter coordinates manually.";
        } else if (err.code === 3) {
          message =
            "Location request timed out. Please try again or enter coordinates manually.";
        }
        setGeoError(message);
        setLocating(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000
      }
    );
  }

  function handleClear() {
    setGeoError("");
    onChange({ latitude: "", longitude: "" });
  }

  const hasValue = Boolean(String(latitude || "").trim() || String(longitude || "").trim());

  return (
    <fieldset className="location-box">
      <legend>{label}</legend>

      <div className="location-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={handleUseCurrentLocation}
          disabled={disabled || locating}
        >
          {locating ? "Getting location..." : "Use my current location"}
        </button>
        {hasValue && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={handleClear}
            disabled={disabled || locating}
          >
            Clear
          </button>
        )}
      </div>

      {geoError && (
        <p className="hint location-error" role="alert">
          {geoError}
        </p>
      )}

      <div className="field-row">
        <div className="field">
          <label htmlFor={`${idPrefix}-latitude`}>Latitude (-90 to 90)</label>
          <input
            id={`${idPrefix}-latitude`}
            name="latitude"
            type="number"
            step="any"
            min="-90"
            max="90"
            placeholder="e.g., 28.6139"
            disabled={disabled}
            value={latitude}
            onChange={(e) => {
              setGeoError("");
              onChange({ latitude: e.target.value, longitude });
            }}
          />
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-longitude`}>Longitude (-180 to 180)</label>
          <input
            id={`${idPrefix}-longitude`}
            name="longitude"
            type="number"
            step="any"
            min="-180"
            max="180"
            placeholder="e.g., 77.2090"
            disabled={disabled}
            value={longitude}
            onChange={(e) => {
              setGeoError("");
              onChange({ latitude, longitude: e.target.value });
            }}
          />
        </div>
      </div>
    </fieldset>
  );
}
