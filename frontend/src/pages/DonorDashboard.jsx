import { useCallback, useEffect, useRef, useState } from "react";
import { donationApi } from "../api/api";
import AlertMessage from "../components/AlertMessage";
import ConfirmModal from "../components/ConfirmModal";
import LocationPickerFields from "../components/LocationPickerFields";
import MapView from "../components/MapView";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../context/useAuth";
import { useSocket } from "../context/useSocket";
import { formatDateTime, toDateTimeLocalValue } from "../utils/dateFormat";
import {
  buildGeoJsonPoint,
  extractLatLng,
  formatCoordinates,
  geoJsonToLatLng
} from "../utils/locationHelpers";

const INITIAL_FORM = {
  foodName: "",
  quantity: "",
  unit: "meals",
  address: "",
  expiresAt: "",
  latitude: "",
  longitude: ""
};

export default function DonorDashboard() {
  const { user } = useAuth();
  const { subscribeUpdates } = useSocket();
  const [donations, setDonations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [form, setForm] = useState(() => ({
    ...INITIAL_FORM,
    address: user?.address || "",
    expiresAt: toDateTimeLocalValue(),
    ...extractLatLng(user?.location)
  }));
  const [editingId, setEditingId] = useState(null);
  const [formKey, setFormKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [confirmDonation, setConfirmDonation] = useState(null);
  const abortControllerRef = useRef(null);

  const loadDonations = useCallback(async ({ silent = false } = {}) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const data = await donationApi.getMine({ signal: controller.signal });
      if (controller.signal.aborted) return;
      setDonations(data.donations || []);
      if (!silent) {
        setError("");
      }
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        return;
      }
      if (!silent) {
        setError(err.message || "Failed to load your donations");
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    donationApi
      .getMine({ signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setDonations(data.donations || []);
        setError("");
      })
      .catch((err) => {
        if (err?.name === "AbortError" || controller.signal.aborted) {
          return;
        }
        setError(err.message || "Failed to load your donations");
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
  }, []);

  useEffect(() => {
    let timerId = null;
    const unsubscribe = subscribeUpdates(() => {
      if (timerId) {
        clearTimeout(timerId);
      }
      timerId = setTimeout(() => {
        timerId = null;
        loadDonations({ silent: true });
      }, 300);
    });

    return () => {
      if (timerId) {
        clearTimeout(timerId);
      }
      unsubscribe();
    };
  }, [subscribeUpdates, loadDonations]);

  function resetForm() {
    setEditingId(null);
    setFormKey((prev) => prev + 1);
    setForm({
      ...INITIAL_FORM,
      address: user?.address || "",
      expiresAt: toDateTimeLocalValue(),
      ...extractLatLng(user?.location)
    });
  }

  function startEdit(donation) {
    setEditingId(donation._id);
    setError("");
    setSuccess("");
    setForm({
      foodName: donation.foodName,
      quantity: String(donation.quantity),
      unit: donation.unit,
      address: donation.address,
      expiresAt: toDateTimeLocalValue(donation.expiresAt),
      ...extractLatLng(donation.location)
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");

    const qty = Number(form.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Quantity must be greater than 0.");
      return;
    }

    const expiresDate = new Date(form.expiresAt);
    if (Number.isNaN(expiresDate.getTime()) || expiresDate <= new Date()) {
      setError("Expiry date and time must be in the future.");
      return;
    }

    const locationResult = buildGeoJsonPoint(form.latitude, form.longitude);
    if (locationResult.error) {
      setError(locationResult.error);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        foodName: form.foodName.trim(),
        quantity: qty,
        unit: form.unit.trim(),
        address: form.address.trim(),
        expiresAt: expiresDate.toISOString(),
        ...(editingId || locationResult.location
          ? { location: locationResult.location }
          : {})
      };

      if (editingId) {
        await donationApi.update(editingId, payload);
        setSuccess("Food donation updated.");
      } else {
        await donationApi.create(payload);
        setSuccess("Food donation posted.");
      }
      resetForm();
      await loadDonations();
    } catch (err) {
      setError(err.message || "Could not save donation");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancel(id) {
    setError("");
    setSuccess("");
    setBusyId(id);
    try {
      await donationApi.cancel(id);
      if (editingId === id) {
        resetForm();
      }
      setSuccess("Donation cancelled.");
      await loadDonations();
    } catch (err) {
      setError(err.message || "Could not cancel donation");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="container page-section">
      <div className="page-header">
        <div>
          <h1>Donor Dashboard</h1>
          <p className="muted-text">
            Post surplus food and manage your available listings.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={loadDonations}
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

      <div className="dashboard-layout">
        <section className="card" aria-labelledby="donation-form-heading">
          <h2 id="donation-form-heading">
            {editingId ? "Edit Food Donation" : "Add Surplus Food"}
          </h2>

          <form key={formKey} onSubmit={handleSubmit} className="form-stack">
            <div className="field">
              <label htmlFor="food-name">Food name</label>
              <input
                id="food-name"
                name="foodName"
                type="text"
                required
                placeholder="e.g., Cooked rice & vegetable curry"
                value={form.foodName}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, foodName: e.target.value }))
                }
              />
            </div>

            <div className="field-row">
              <div className="field">
                <label htmlFor="food-quantity">Quantity</label>
                <input
                  id="food-quantity"
                  name="quantity"
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={form.quantity}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, quantity: e.target.value }))
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="food-unit">Unit</label>
                <input
                  id="food-unit"
                  name="unit"
                  type="text"
                  required
                  placeholder="meals, kg, boxes"
                  value={form.unit}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, unit: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="food-address">Pickup address</label>
              <textarea
                id="food-address"
                name="address"
                rows={2}
                required
                value={form.address}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, address: e.target.value }))
                }
              />
            </div>

            <div className="field">
              <label htmlFor="food-expires">Best before / Expires at</label>
              <input
                id="food-expires"
                name="expiresAt"
                type="datetime-local"
                required
                value={form.expiresAt}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, expiresAt: e.target.value }))
                }
              />
            </div>

            <LocationPickerFields
              idPrefix="donor-food"
              label="Pickup coordinates (optional, enables nearby NGO matching)"
              latitude={form.latitude}
              longitude={form.longitude}
              disabled={submitting}
              onChange={({ latitude, longitude }) =>
                setForm((prev) => ({ ...prev, latitude, longitude }))
              }
            />

            {(() => {
              const parsed = buildGeoJsonPoint(form.latitude, form.longitude);
              const pickedLatLng = geoJsonToLatLng(parsed.location);
              const markers = pickedLatLng
                ? [
                    {
                      id: "donor-picked",
                      position: pickedLatLng,
                      label: form.foodName.trim() || "Selected pickup location"
                    }
                  ]
                : [];
              return (
                <MapView
                  markers={markers}
                  height="230px"
                  interactivePick={true}
                  ariaLabel="Pick donation location on map"
                  onPickLocation={({ latitude, longitude }) =>
                    setForm((prev) => ({ ...prev, latitude, longitude }))
                  }
                />
              );
            })()}

            <div className="button-group">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
              >
                {submitting
                  ? "Saving..."
                  : editingId
                  ? "Save Changes"
                  : "Post Donation"}
              </button>
              {editingId && (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={resetForm}
                  disabled={submitting}
                >
                  Cancel Edit
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="card" aria-labelledby="my-donations-heading">
          <h2 id="my-donations-heading">My Food Donations</h2>

          {loading ? (
            <p className="loading-state" role="status">
              Loading your donations...
            </p>
          ) : donations.length === 0 ? (
            <div className="empty-state">
              <p>You haven&apos;t posted any food donations yet.</p>
              <p className="muted-text">
                Use the form to share surplus food with approved NGOs.
              </p>
            </div>
          ) : (
            <div className="item-list">
              {donations.map((donation) => {
                const isExpired = new Date(donation.expiresAt) <= new Date();
                const canModify = donation.status === "Available" && !isExpired;
                return (
                  <article key={donation._id} className="item-card">
                    <div className="item-header">
                      <h3>{donation.foodName}</h3>
                      <StatusBadge status={donation.status} />
                    </div>
                    <dl className="item-details">
                      <div>
                        <dt>Quantity</dt>
                        <dd>
                          {donation.quantity} {donation.unit}
                        </dd>
                      </div>
                      <div>
                        <dt>Address</dt>
                        <dd>{donation.address}</dd>
                      </div>
                      <div>
                        <dt>Expires</dt>
                        <dd>{formatDateTime(donation.expiresAt)}</dd>
                      </div>
                      {formatCoordinates(donation.location) && (
                        <div>
                          <dt>Coordinates</dt>
                          <dd>{formatCoordinates(donation.location)}</dd>
                        </div>
                      )}
                    </dl>
                    {canModify && (
                      <div className="button-group">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => startEdit(donation)}
                          disabled={busyId === donation._id}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => setConfirmDonation(donation)}
                          disabled={busyId === donation._id}
                        >
                          {busyId === donation._id ? "Cancelling..." : "Cancel"}
                        </button>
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
        open={Boolean(confirmDonation)}
        title="Cancel food donation"
        message={
          confirmDonation
            ? `Cancel donation "${confirmDonation.foodName}"? NGOs will no longer be able to request it.`
            : ""
        }
        confirmLabel="Cancel Donation"
        cancelLabel="Keep Donation"
        confirming={Boolean(confirmDonation && busyId === confirmDonation._id)}
        onConfirm={async () => {
          if (!confirmDonation) return;
          const donationId = confirmDonation._id;
          await handleCancel(donationId);
          setConfirmDonation(null);
        }}
        onClose={() => setConfirmDonation(null)}
      />
    </main>
  );
}
