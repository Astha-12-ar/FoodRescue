import { useEffect, useMemo, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
  useMapEvents
} from "react-leaflet";

// Fix Leaflet's default marker icon asset resolution under Vite bundling
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow
});

const DEFAULT_CENTER = [28.6139, 77.209];
const DEFAULT_ZOOM = 12;

function isValidLatLngTuple(pos) {
  return (
    Array.isArray(pos) &&
    pos.length === 2 &&
    typeof pos[0] === "number" &&
    typeof pos[1] === "number" &&
    Number.isFinite(pos[0]) &&
    Number.isFinite(pos[1])
  );
}

function FitMapViewport({ positions, zoom }) {
  const map = useMap();

  useEffect(() => {
    if (positions.length >= 2) {
      const bounds = L.latLngBounds(positions);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: false });
    } else if (positions.length === 1) {
      map.setView(positions[0], zoom, { animate: false });
    }
  }, [map, positions, zoom]);

  return null;
}

function MapSafeCleanup() {
  const map = useMap();

  useEffect(() => {
    return () => {
      try {
        map.stop();
        map.closePopup();
      } catch {
        // Ignore cleanup errors if Leaflet container is already detached
      }
    };
  }, [map]);

  return null;
}

function MapClickHandler({ enabled, onPickLocation }) {
  useMapEvents({
    click(event) {
      if (!enabled || !onPickLocation) return;
      onPickLocation({
        latitude: String(Number(event.latlng.lat.toFixed(6))),
        longitude: String(Number(event.latlng.lng.toFixed(6)))
      });
    }
  });

  return null;
}

export default function MapView({
  markers = [],
  center,
  zoom = DEFAULT_ZOOM,
  height = "300px",
  loading = false,
  error = "",
  emptyMessage = "No map locations available.",
  interactivePick = false,
  onPickLocation,
  ariaLabel = "Interactive map"
}) {
  const [tileError, setTileError] = useState(false);

  const validMarkers = useMemo(
    () => markers.filter((marker) => isValidLatLngTuple(marker.position)),
    [markers]
  );

  const positions = useMemo(
    () => validMarkers.map((marker) => marker.position),
    [validMarkers]
  );

  const initialCenter = useMemo(() => {
    if (isValidLatLngTuple(center)) return center;
    if (positions.length > 0) return positions[0];
    return DEFAULT_CENTER;
  }, [center, positions]);

  if (loading) {
    return (
      <p className="loading-state" role="status">
        Loading map...
      </p>
    );
  }

  if (error) {
    return (
      <div className="empty-state location-error" role="alert">
        <p>{error}</p>
      </div>
    );
  }

  if (!interactivePick && validMarkers.length === 0) {
    return (
      <div className="empty-state">
        <p>{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="map-section">
      {tileError && (
        <p className="hint location-error" role="status">
          Map tiles failed to load. Markers and coordinates remain available.
        </p>
      )}
      <div
        className="map-wrapper"
        role="region"
        aria-label={ariaLabel}
        style={{ height }}
      >
        <MapContainer
          center={initialCenter}
          zoom={zoom}
          scrollWheelZoom={false}
          zoomAnimation={false}
          markerZoomAnimation={false}
          className="leaflet-map-canvas"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{
              tileerror: () => setTileError(true),
              tileload: () => setTileError(false)
            }}
          />
          <FitMapViewport positions={positions} zoom={zoom} />
          <MapSafeCleanup />
          <MapClickHandler
            enabled={interactivePick}
            onPickLocation={onPickLocation}
          />
          {validMarkers.map((marker) => (
            <Marker key={marker.id} position={marker.position}>
              {(marker.popupContent || marker.label) && (
                <Popup>
                  {marker.popupContent || <span>{marker.label}</span>}
                </Popup>
              )}
            </Marker>
          ))}
        </MapContainer>
      </div>
      {interactivePick && (
        <p className="hint">
          Click anywhere on the map to set latitude and longitude, or type them
          above.
        </p>
      )}
    </div>
  );
}
