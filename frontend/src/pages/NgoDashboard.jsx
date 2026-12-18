import { useCallback, useEffect, useRef, useState } from "react";
import { authApi, donationApi, pickupApi } from "../api/api";
import AlertMessage from "../components/AlertMessage";
import ConfirmModal from "../components/ConfirmModal";
import LocationPickerFields from "../components/LocationPickerFields";
import MapView from "../components/MapView";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../context/useAuth";
import { useSocket } from "../context/useSocket";
import { formatDateTime } from "../utils/dateFormat";
import {
  buildGeoJsonPoint,
  extractLatLng,
  formatCoordinates,
  geoJsonToLatLng
} from "../utils/locationHelpers";

const CANCELLABLE_PICKUP_STATUSES = ["Pending", "Assigned", "Accepted"];
const DISTANCE_OPTIONS = [
  { value: 5000, label: "Within 5 km" },
  { value: 10000, label: "Within 10 km" },
  { value: 25000, label: "Within 25 km" },
  { value: 50000, label: "Within 50 km" }
];
const PRIORITY_BADGE_CLASSES = {
  High: "badge-danger",
  Medium: "badge-warning",
  Low: "badge-muted"
};

export default function NgoDashboard() {
  const { user, refreshUser } = useAuth();
  const { subscribeUpdates } = useSocket();
  const isApproved = user?.isApproved;
  const ngoLocation = user?.location;
  const [availableDonations, setAvailableDonations] = useState([]);
  const [pickups, setPickups] = useState([]);
  const [maxDistance, setMaxDistance] = useState(10000);
  const [hasNgoLocation, setHasNgoLocation] = useState(() =>
    Boolean(ngoLocation?.coordinates)
  );
  const [editedLocationForm, setEditedLocationForm] = useState(null);
  const [savingLocation, setSavingLocation] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [confirmPickup, setConfirmPickup] = useState(null);
  const abortControllerRef = useRef(null);

  const locationForm = editedLocationForm ?? extractLatLng(ngoLocation);

  const loadData = useCallback(
    async ({ preserveError = false, silent = false, distance = maxDistance } = {}) => {
      if (isApproved !== true) {
        setLoading(false);
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (!preserveError && !silent) {
        setError("");
      }
      if (!silent) {
        setLoading(true);
      }
      try {
        const [availData, pickupData] = await Promise.all([
          donationApi.getNearby({ maxDistance: distance }, { signal: controller.signal }),
          pickupApi.getNgoPickups({ signal: controller.signal })
        ]);
        if (controller.signal.aborted) return;
        setAvailableDonations(availData.donations || []);
        setHasNgoLocation(
          availData.meta?.hasNgoLocation ?? Boolean(ngoLocation?.coordinates)
        );
        setPickups(pickupData.pickups || []);
      } catch (err) {
        if (err?.name === "AbortError" || controller.signal.aborted) {
          return;
        }
        if (!preserveError && !silent) {
          setError(err.message || "Failed to load NGO dashboard data");
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setLoading(false);
        }
      }
    },
    [isApproved, ngoLocation, maxDistance]
  );

  useEffect(() => {
    if (isApproved !== true) {
      return undefined;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    Promise.all([
      donationApi.getNearby({ maxDistance: 10000 }, { signal: controller.signal }),
      pickupApi.getNgoPickups({ signal: controller.signal })
    ])
      .then(([availData, pickupData]) => {
        if (controller.signal.aborted) return;
        setAvailableDonations(availData.donations || []);
        setHasNgoLocation(Boolean(availData.meta?.hasNgoLocation));
        setPickups(pickupData.pickups || []);
        setError("");
      })
      .catch((err) => {
        if (err?.name === "AbortError" || controller.signal.aborted) {
          return;
        }
        setError(err.message || "Failed to load NGO dashboard data");
      })
      .finally(() => {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, [isApproved]);

  useEffect(() => {
    let timerId = null;
    const unsubscribe = subscribeUpdates((event) => {
      if (event?.type === "ngo_approved") {
        refreshUser();
        return;
      }
      if (isApproved === true) {
        if (timerId) {
          clearTimeout(timerId);
        }
        timerId = setTimeout(() => {
          timerId = null;
          loadData({ preserveError: true, silent: true });
        }, 300);
      }
    });

    return () => {
      if (timerId) {
        clearTimeout(timerId);
      }
      unsubscribe();
    };
  }, [subscribeUpdates, isApproved, refreshUser, loadData]);

  async function handleRefreshStatus() {
    setError("");
    setSuccess("");
    try {
      const updatedUser = await refreshUser();
      if (updatedUser?.isApproved === true) {
        setSuccess("Your NGO account has been approved!");
      } else if (updatedUser?.isApproved === false) {
        setError("Your NGO account is still pending admin approval.");
      }
    } catch (err) {
      setError(err.message || "Could not check approval status");
    }
  }

  async function handleRequest(foodId) {
    setError("");
    setSuccess("");
    setBusyId(foodId);
    try {
      await pickupApi.requestPickup(foodId);
      setSuccess("Food reserved! Pickup request is now Pending admin assignment.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not request this donation");
      await loadData({ preserveError: true });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancelPickup(pickupId) {
    setError("");
    setSuccess("");
    setBusyId(pickupId);
    try {
      await pickupApi.cancelNgoPickup(pickupId);
      setSuccess("Pickup request cancelled.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not cancel request");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmReceipt(pickupId) {
    setError("");
    setSuccess("");
    setBusyId(pickupId);
    try {
      await pickupApi.confirmNgoReceipt(pickupId);
      setSuccess("Receipt confirmed. Pickup marked as Completed.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not confirm receipt");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveLocation(event) {
    event.preventDefault();
    setError("");
    setSuccess("");

    const locationResult = buildGeoJsonPoint(
      locationForm.latitude,
      locationForm.longitude
    );
    if (locationResult.error) {
      setError(locationResult.error);
      return;
    }

    setSavingLocation(true);
    try {
      const data = await authApi.updateLocation(locationResult.location);
      setEditedLocationForm(null);
      await refreshUser();
      setSuccess(data.message || "NGO location updated.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not update NGO location");
    } finally {
      setSavingLocation(false);
    }
  }

  if (user?.isApproved === false) {
    return (
      <main className="container page-section">
        <section className="card pending-card">
          <h1>NGO Account Pending Approval</h1>
          <p>
            Thank you for registering with FoodRescue. An administrator must
            approve your NGO account before you can browse and request surplus food.
          </p>
          <AlertMessage type="error" message={error} onDismiss={() => setError("")} />
          <AlertMessage
            type="success"
            message={success}
            onDismiss={() => setSuccess("")}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleRefreshStatus}
          >
            Check Approval Status
          </button>
        </section>
      </main>
    );
  }

  if (user?.isApproved !== true) {
    return (
      <main className="container page-section">
        <p className="loading-state" role="status">
          Verifying NGO account status...
        </p>
      </main>
    );
  }

  return (
    <main className="container page-section">
      <div className="page-header">
        <div>
          <h1>NGO Dashboard</h1>
          <p className="muted-text">
            Browse unexpired food donations, manage requests, and confirm deliveries.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => loadData()}
          disabled={loading}
        >
          Refresh
        </button>
      </div>

      <AlertMessage type="error" message={error} onDismiss={() => setError("")} />
      <AlertMessage
        type="success"
        message={success}
        onDismiss={() => setSuccess("")}
      />

      <section className="card location-panel" aria-labelledby="ngo-location-heading">
        <div className="location-panel-header">
          <div>
            <h2 id="ngo-location-heading">Organization Location</h2>
            <p className="muted-text">
              {hasNgoLocation
                ? `Saved coordinates: ${formatCoordinates(user?.location)}`
                : "Set your NGO coordinates to match nearby food donations by distance."}
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveLocation} className="form-stack">
          <LocationPickerFields
            idPrefix="ngo-profile"
            label="NGO coordinates"
            latitude={locationForm.latitude}
            longitude={locationForm.longitude}
            disabled={savingLocation}
            onChange={setEditedLocationForm}
          />
          <div className="button-group">
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={savingLocation}
            >
              {savingLocation ? "Saving..." : "Save Location"}
            </button>
          </div>
        </form>
      </section>

      <section className="card map-card-block" aria-labelledby="ngo-map-heading">
        <div className="section-header-row">
          <h2 id="ngo-map-heading">Available Donations Map</h2>
        </div>
        {(() => {
          const mapMarkers = [];
          const ngoLatLng = geoJsonToLatLng(user?.location);
          if (ngoLatLng) {
            mapMarkers.push({
              id: "ngo-self",
              position: ngoLatLng,
              label: `Your NGO (${user?.name || "NGO"})`
            });
          }
          for (const donation of availableDonations) {
            const pos = geoJsonToLatLng(donation.location);
            if (!pos) continue;
            mapMarkers.push({
              id: donation._id,
              position: pos,
              popupContent: (
                <div className="map-popup">
                  <strong>{donation.foodName}</strong>
                  <p>
                    {donation.quantity} {donation.unit}
                  </p>
                  <p>Expires: {formatDateTime(donation.expiresAt)}</p>
                  {typeof donation.distanceKm === "number" && (
                    <p>{donation.distanceKm} km away</p>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleRequest(donation._id)}
                    disabled={busyId === donation._id}
                  >
                    {busyId === donation._id ? "Requesting..." : "Request Food"}
                  </button>
                </div>
              )
            });
          }
          return (
            <MapView
              markers={mapMarkers}
              height="320px"
              loading={loading && mapMarkers.length === 0}
              error={error}
              emptyMessage={
                availableDonations.length === 0
                  ? "No unexpired food donations to show on the map."
                  : "None of the listed donations or your NGO have map coordinates yet."
              }
              ariaLabel="Nearby available donations map"
            />
          );
        })()}
      </section>

      <div className="dashboard-layout">
        <section className="card" aria-labelledby="available-food-heading">
          <div className="section-header-row">
            <h2 id="available-food-heading">
              {hasNgoLocation ? "Nearby Available Donations" : "Available Food Donations"}
            </h2>
            {hasNgoLocation && (
              <div className="distance-filter">
                <label htmlFor="ngo-max-distance" className="visually-hidden">
                  Maximum distance
                </label>
                <select
                  id="ngo-max-distance"
                  value={maxDistance}
                  onChange={(e) => {
                    const nextDistance = Number(e.target.value);
                    setMaxDistance(nextDistance);
                    loadData({ distance: nextDistance });
                  }}
                  disabled={loading}
                >
                  {DISTANCE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!hasNgoLocation && (
            <p className="hint location-fallback-note">
              Showing priority-only order because your NGO location is not set yet.
            </p>
          )}

          {loading ? (
            <p className="loading-state" role="status">
              Loading available donations...
            </p>
          ) : availableDonations.length === 0 ? (
            <div className="empty-state">
              <p>
                {hasNgoLocation
                  ? `No unexpired food donations found within ${maxDistance / 1000} km.`
                  : "No unexpired food donations are currently available."}
              </p>
              <p className="muted-text">
                {hasNgoLocation
                  ? "Try increasing the distance radius or click Refresh."
                  : "Check back soon or click Refresh."}
              </p>
            </div>
          ) : (
            <div className="item-list">
              {availableDonations.map((donation) => (
                <article key={donation._id} className="item-card">
                  <div className="item-header">
                    <h3>{donation.foodName}</h3>
                    <div className="badge-group">
                      {donation.priorityLevel && (
                        <span
                          className={`badge ${
                            PRIORITY_BADGE_CLASSES[donation.priorityLevel] || "badge-muted"
                          }`}
                        >
                          {donation.priorityLevel} Priority
                        </span>
                      )}
                      <StatusBadge status={donation.status} />
                    </div>
                  </div>
                  <dl className="item-details">
                    <div>
                      <dt>Quantity</dt>
                      <dd>
                        {donation.quantity} {donation.unit}
                      </dd>
                    </div>
                    <div>
                      <dt>Donor</dt>
                      <dd>
                        {donation.donor?.name || "Donor"}
                        {donation.donor?.phone ? ` (${donation.donor.phone})` : ""}
                      </dd>
                    </div>
                    <div>
                      <dt>Pickup address</dt>
                      <dd>{donation.address}</dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd>{formatDateTime(donation.expiresAt)}</dd>
                    </div>
                    {typeof donation.distanceKm === "number" && (
                      <div>
                        <dt>Distance</dt>
                        <dd>{donation.distanceKm} km away</dd>
                      </div>
                    )}
                  </dl>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleRequest(donation._id)}
                    disabled={busyId === donation._id}
                  >
                    {busyId === donation._id ? "Requesting..." : "Request Food"}
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="ngo-requests-heading">
          <h2 id="ngo-requests-heading">My Pickup Requests</h2>

          {loading ? (
            <p className="loading-state" role="status">
              Loading your requests...
            </p>
          ) : pickups.length === 0 ? (
            <div className="empty-state">
              <p>You haven&apos;t requested any food donations yet.</p>
            </div>
          ) : (
            <div className="item-list">
              {pickups.map((pickup) => {
                const canCancel = CANCELLABLE_PICKUP_STATUSES.includes(pickup.status);
                const isFoodExpired =
                  Boolean(pickup.requiresAdminIntervention) ||
                  pickup.food?.status === "Expired" ||
                  (pickup.food?.expiresAt &&
                    new Date(pickup.food.expiresAt) <= new Date());
                const canConfirm =
                  pickup.status === "Delivered" && !isFoodExpired;
                return (
                  <article key={pickup._id} className="item-card">
                    <div className="item-header">
                      <h3>{pickup.food?.foodName || "Food item"}</h3>
                      <div className="badge-group">
                        {pickup.requiresAdminIntervention && (
                          <span className="badge badge-danger">
                            Intervention Required
                          </span>
                        )}
                        <StatusBadge status={pickup.status} />
                      </div>
                    </div>
                    <dl className="item-details">
                      <div>
                        <dt>Quantity</dt>
                        <dd>
                          {pickup.food?.quantity} {pickup.food?.unit}
                        </dd>
                      </div>
                      <div>
                        <dt>Pickup address</dt>
                        <dd>{pickup.food?.address || "—"}</dd>
                      </div>
                      <div>
                        <dt>Expires</dt>
                        <dd>{formatDateTime(pickup.food?.expiresAt)}</dd>
                      </div>
                      <div>
                        <dt>Volunteer</dt>
                        <dd>
                          {pickup.volunteer
                            ? `${pickup.volunteer.name}${
                                pickup.volunteer.phone ? ` (${pickup.volunteer.phone})` : ""
                              }`
                            : "Not assigned yet"}
                        </dd>
                      </div>
                      {pickup.status === "Cancelled" && pickup.cancellationReason && (
                        <div>
                          <dt>Cancellation reason</dt>
                          <dd>{pickup.cancellationReason}</dd>
                        </div>
                      )}
                    </dl>
                    {pickup.requiresAdminIntervention && (
                      <p className="intervention-note" role="status">
                        {pickup.interventionReason ||
                          "Food expired in transit and is awaiting admin intervention."}
                      </p>
                    )}
                    {(canCancel || canConfirm) && (
                      <div className="button-group">
                        {canCancel && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmPickup(pickup)}
                            disabled={busyId === pickup._id}
                          >
                            {busyId === pickup._id
                              ? "Cancelling..."
                              : "Cancel Request"}
                          </button>
                        )}
                        {canConfirm && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleConfirmReceipt(pickup._id)}
                            disabled={busyId === pickup._id}
                          >
                            {busyId === pickup._id
                              ? "Confirming..."
                              : "Confirm Receipt"}
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <ConfirmModal
        open={Boolean(confirmPickup)}
        title="Cancel pickup request"
        message={
          confirmPickup
            ? `Cancel pickup request for "${
                confirmPickup.food?.foodName || "this food item"
              }"?`
            : ""
        }
        confirmLabel="Cancel Request"
        cancelLabel="Keep Request"
        confirming={Boolean(confirmPickup && busyId === confirmPickup._id)}
        onConfirm={async () => {
          if (!confirmPickup) return;
          const pickupId = confirmPickup._id;
          await handleCancelPickup(pickupId);
          setConfirmPickup(null);
        }}
        onClose={() => setConfirmPickup(null)}
      />
    </main>
  );
}
