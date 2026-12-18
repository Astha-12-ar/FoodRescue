import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi } from "../api/api";
import AlertMessage from "../components/AlertMessage";
import ConfirmModal from "../components/ConfirmModal";
import MapView from "../components/MapView";
import StatusBadge from "../components/StatusBadge";
import { useSocket } from "../context/useSocket";
import { formatDateTime } from "../utils/dateFormat";
import { buildPickupMarkers } from "../utils/locationHelpers";

const REJECTABLE_STATUSES = ["Pending", "Assigned", "Accepted"];

export default function AdminDashboard() {
  const { subscribeUpdates } = useSocket();
  const [activeTab, setActiveTab] = useState("pickups");
  const [ngos, setNgos] = useState([]);
  const [volunteers, setVolunteers] = useState([]);
  const [pickups, setPickups] = useState([]);
  const [donations, setDonations] = useState([]);
  const [selectedVolunteers, setSelectedVolunteers] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [confirmRejectPickup, setConfirmRejectPickup] = useState(null);
  const [confirmResolvePickup, setConfirmResolvePickup] = useState(null);
  const abortControllerRef = useRef(null);

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (!silent) {
      setError("");
      setLoading(true);
    }
    try {
      const [ngoData, volunteerData, pickupData, donationData] = await Promise.all([
        adminApi.getNgos({ signal: controller.signal }),
        adminApi.getVolunteers({ signal: controller.signal }),
        adminApi.getPickups({ signal: controller.signal }),
        adminApi.getDonations({ signal: controller.signal })
      ]);
      if (controller.signal.aborted) return;
      setNgos(ngoData.ngos || []);
      setVolunteers(volunteerData.volunteers || []);
      setPickups(pickupData.pickups || []);
      setDonations(donationData.donations || []);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        return;
      }
      if (!silent) {
        setError(err.message || "Failed to load admin data");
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
    Promise.all([
      adminApi.getNgos({ signal: controller.signal }),
      adminApi.getVolunteers({ signal: controller.signal }),
      adminApi.getPickups({ signal: controller.signal }),
      adminApi.getDonations({ signal: controller.signal })
    ])
      .then(([ngoData, volunteerData, pickupData, donationData]) => {
        if (controller.signal.aborted) return;
        setNgos(ngoData.ngos || []);
        setVolunteers(volunteerData.volunteers || []);
        setPickups(pickupData.pickups || []);
        setDonations(donationData.donations || []);
        setError("");
      })
      .catch((err) => {
        if (err?.name === "AbortError" || controller.signal.aborted) {
          return;
        }
        setError(err.message || "Failed to load admin data");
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
        loadData({ silent: true });
      }, 300);
    });

    return () => {
      if (timerId) {
        clearTimeout(timerId);
      }
      unsubscribe();
    };
  }, [subscribeUpdates, loadData]);

  async function handleApproveNgo(id) {
    setError("");
    setSuccess("");
    setBusyId(id);
    try {
      await adminApi.approveNgo(id);
      setSuccess("NGO approved.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not approve NGO");
    } finally {
      setBusyId(null);
    }
  }

  async function handleAssignVolunteer(pickupId) {
    const volunteerId = selectedVolunteers[pickupId];
    if (!volunteerId) {
      setError("Please select a volunteer first.");
      return;
    }

    setError("");
    setSuccess("");
    setBusyId(pickupId);
    try {
      await adminApi.assignVolunteer(pickupId, volunteerId);
      setSuccess("Volunteer assigned to pickup.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not assign volunteer");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRejectPickup(pickupId) {
    setError("");
    setSuccess("");
    setBusyId(pickupId);
    try {
      await adminApi.rejectPickup(pickupId);
      setSuccess("Pickup request rejected.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not reject pickup");
    } finally {
      setBusyId(null);
    }
  }

  async function handleResolveExpiredPickup(pickupId) {
    setError("");
    setSuccess("");
    setBusyId(pickupId);
    try {
      await adminApi.resolveExpiredPickup(pickupId);
      setSuccess("Expired in-transit pickup closed.");
      await loadData();
    } catch (err) {
      setError(err.message || "Could not close expired pickup");
    } finally {
      setBusyId(null);
    }
  }

  const pendingNgoCount = ngos.filter((ngo) => !ngo.isApproved).length;
  const pendingPickupCount = pickups.filter((p) => p.status === "Pending").length;
  const interventionCount = pickups.filter((p) => p.requiresAdminIntervention).length;

  return (
    <main className="container page-section">
      <div className="page-header">
        <div>
          <h1>Admin Dashboard</h1>
          <p className="muted-text">
            Approve NGOs, assign volunteers, and oversee food redistribution.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={loadData}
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

      <div className="tab-bar" role="tablist" aria-label="Admin sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "pickups"}
          className={`tab-btn ${activeTab === "pickups" ? "active" : ""}`}
          onClick={() => setActiveTab("pickups")}
        >
          Pickup Requests ({pendingPickupCount} pending
          {interventionCount > 0 ? `, ${interventionCount} flagged` : ""})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ngos"}
          className={`tab-btn ${activeTab === "ngos" ? "active" : ""}`}
          onClick={() => setActiveTab("ngos")}
        >
          NGO Approvals ({pendingNgoCount} pending)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "donations"}
          className={`tab-btn ${activeTab === "donations" ? "active" : ""}`}
          onClick={() => setActiveTab("donations")}
        >
          All Donations ({donations.length})
        </button>
      </div>

      {loading ? (
        <section className="card">
          <p className="loading-state" role="status">
            Loading admin overview...
          </p>
        </section>
      ) : activeTab === "pickups" ? (
        <section className="card" aria-labelledby="admin-pickups-heading">
          <h2 id="admin-pickups-heading">Pickup Requests</h2>
          {pickups.length === 0 ? (
            <div className="empty-state">
              <p>No pickup requests yet.</p>
            </div>
          ) : (
            <div className="item-list">
              {pickups.map((pickup) => {
                const canAssign = pickup.status === "Pending";
                const canReject = REJECTABLE_STATUSES.includes(pickup.status);
                const canResolveExpired =
                  Boolean(pickup.requiresAdminIntervention) &&
                  !["Completed", "Rejected", "Cancelled"].includes(pickup.status);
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
                        <dt>Donor</dt>
                        <dd>
                          {pickup.donor?.name || "—"} — {pickup.food?.address || "—"}
                        </dd>
                      </div>
                      <div>
                        <dt>NGO</dt>
                        <dd>
                          {pickup.ngo?.name || "—"}
                          {pickup.ngo?.address ? ` (${pickup.ngo.address})` : ""}
                        </dd>
                      </div>
                      <div>
                        <dt>Volunteer</dt>
                        <dd>{pickup.volunteer?.name || "Unassigned"}</dd>
                      </div>
                      <div>
                        <dt>Food expires</dt>
                        <dd>{formatDateTime(pickup.food?.expiresAt)}</dd>
                      </div>
                      {pickup.status === "Cancelled" && pickup.cancellationReason && (
                        <div>
                          <dt>Cancellation reason</dt>
                          <dd>{pickup.cancellationReason}</dd>
                        </div>
                      )}
                    </dl>

                    {(() => {
                      const { markers, hasPickupPoint, hasDropPoint } =
                        buildPickupMarkers(pickup);
                      if (markers.length === 0) {
                        return (
                          <p className="hint">
                            No map coordinates available for this pickup.
                          </p>
                        );
                      }
                      return (
                        <div className="pickup-map-block">
                          <MapView
                            markers={markers}
                            height="210px"
                            ariaLabel={`Map for ${pickup.food?.foodName || "pickup"}`}
                          />
                          {(!hasPickupPoint || !hasDropPoint) && (
                            <p className="hint">
                              {!hasPickupPoint
                                ? "Donor pickup coordinates not provided."
                                : "NGO drop-off coordinates not provided."}
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {pickup.requiresAdminIntervention && (
                      <p className="intervention-note" role="status">
                        {pickup.interventionReason ||
                          "Food expired in transit and requires admin intervention."}
                      </p>
                    )}

                    {(canAssign || canReject || canResolveExpired) && (
                      <div className="admin-actions">
                        {canAssign && (
                          <div className="assign-row">
                            <label
                              htmlFor={`vol-${pickup._id}`}
                              className="visually-hidden"
                            >
                              Select volunteer for {pickup.food?.foodName}
                            </label>
                            <select
                              id={`vol-${pickup._id}`}
                              value={selectedVolunteers[pickup._id] || ""}
                              onChange={(e) =>
                                setSelectedVolunteers((prev) => ({
                                  ...prev,
                                  [pickup._id]: e.target.value
                                }))
                              }
                            >
                              <option value="">Select volunteer...</option>
                              {volunteers.map((vol) => (
                                <option key={vol.id} value={vol.id}>
                                  {vol.name} ({vol.email})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => handleAssignVolunteer(pickup._id)}
                              disabled={
                                busyId === pickup._id || volunteers.length === 0
                              }
                            >
                              {busyId === pickup._id
                                ? "Assigning..."
                                : "Assign Volunteer"}
                            </button>
                          </div>
                        )}
                        {canReject && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmRejectPickup(pickup)}
                            disabled={busyId === pickup._id}
                          >
                            {busyId === pickup._id ? "Rejecting..." : "Reject"}
                          </button>
                        )}
                        {canResolveExpired && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmResolvePickup(pickup)}
                            disabled={busyId === pickup._id}
                          >
                            {busyId === pickup._id
                              ? "Closing..."
                              : "Close Expired Pickup"}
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
      ) : activeTab === "ngos" ? (
        <section className="card" aria-labelledby="admin-ngos-heading">
          <h2 id="admin-ngos-heading">Registered NGOs</h2>
          {ngos.length === 0 ? (
            <div className="empty-state">
              <p>No NGO accounts registered yet.</p>
            </div>
          ) : (
            <div className="item-list">
              {ngos.map((ngo) => (
                <article key={ngo.id} className="item-card">
                  <div className="item-header">
                    <h3>{ngo.name}</h3>
                    <span
                      className={`badge ${
                        ngo.isApproved ? "badge-success" : "badge-warning"
                      }`}
                    >
                      {ngo.isApproved ? "Approved" : "Pending Approval"}
                    </span>
                  </div>
                  <dl className="item-details">
                    <div>
                      <dt>Email</dt>
                      <dd>{ngo.email}</dd>
                    </div>
                    <div>
                      <dt>Phone</dt>
                      <dd>{ngo.phone || "—"}</dd>
                    </div>
                    <div>
                      <dt>Address</dt>
                      <dd>{ngo.address || "—"}</dd>
                    </div>
                  </dl>
                  {!ngo.isApproved && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleApproveNgo(ngo.id)}
                      disabled={busyId === ngo.id}
                    >
                      {busyId === ngo.id ? "Approving..." : "Approve NGO"}
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="card" aria-labelledby="admin-donations-heading">
          <h2 id="admin-donations-heading">All Food Donations</h2>
          {donations.length === 0 ? (
            <div className="empty-state">
              <p>No food donations recorded yet.</p>
            </div>
          ) : (
            <div className="item-list">
              {donations.map((donation) => (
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
                      <dt>Donor</dt>
                      <dd>{donation.donor?.name || "—"}</dd>
                    </div>
                    <div>
                      <dt>Address</dt>
                      <dd>{donation.address}</dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd>{formatDateTime(donation.expiresAt)}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      <ConfirmModal
        open={Boolean(confirmRejectPickup)}
        title="Reject pickup request"
        message={
          confirmRejectPickup
            ? `Reject the pickup request for "${
                confirmRejectPickup.food?.foodName || "this food item"
              }"?`
            : ""
        }
        confirmLabel="Reject Pickup"
        cancelLabel="Keep Request"
        confirming={Boolean(
          confirmRejectPickup && busyId === confirmRejectPickup._id
        )}
        onConfirm={async () => {
          if (!confirmRejectPickup) return;
          const pickupId = confirmRejectPickup._id;
          await handleRejectPickup(pickupId);
          setConfirmRejectPickup(null);
        }}
        onClose={() => setConfirmRejectPickup(null)}
      />

      <ConfirmModal
        open={Boolean(confirmResolvePickup)}
        title="Close expired in-transit pickup"
        message={
          confirmResolvePickup
            ? `Mark the flagged in-transit pickup for "${
                confirmResolvePickup.food?.foodName || "this food item"
              }" as Cancelled (expired in transit)?`
            : ""
        }
        confirmLabel="Close Pickup"
        cancelLabel="Go Back"
        confirming={Boolean(
          confirmResolvePickup && busyId === confirmResolvePickup._id
        )}
        onConfirm={async () => {
          if (!confirmResolvePickup) return;
          const pickupId = confirmResolvePickup._id;
          await handleResolveExpiredPickup(pickupId);
          setConfirmResolvePickup(null);
        }}
        onClose={() => setConfirmResolvePickup(null)}
      />
    </main>
  );
}
