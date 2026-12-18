import { useCallback, useEffect, useRef, useState } from "react";
import { pickupApi } from "../api/api";
import AlertMessage from "../components/AlertMessage";
import ConfirmModal from "../components/ConfirmModal";
import MapView from "../components/MapView";
import StatusBadge from "../components/StatusBadge";
import { useSocket } from "../context/useSocket";
import { formatDateTime } from "../utils/dateFormat";
import { buildPickupMarkers } from "../utils/locationHelpers";

export default function VolunteerDashboard() {
  const { subscribeUpdates } = useSocket();
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [confirmDeclineTask, setConfirmDeclineTask] = useState(null);
  const abortControllerRef = useRef(null);

  const loadTasks = useCallback(async ({ silent = false } = {}) => {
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
      const data = await pickupApi.getVolunteerPickups({ signal: controller.signal });
      if (controller.signal.aborted) return;
      setTasks(data.pickups || []);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        return;
      }
      if (!silent) {
        setError(err.message || "Failed to load your assigned tasks");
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
    pickupApi
      .getVolunteerPickups({ signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setTasks(data.pickups || []);
        setError("");
      })
      .catch((err) => {
        if (err?.name === "AbortError" || controller.signal.aborted) {
          return;
        }
        setError(err.message || "Failed to load your assigned tasks");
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
        loadTasks({ silent: true });
      }, 300);
    });

    return () => {
      if (timerId) {
        clearTimeout(timerId);
      }
      unsubscribe();
    };
  }, [subscribeUpdates, loadTasks]);

  async function runAction(taskId, actionFn, successMessage) {
    setError("");
    setSuccess("");
    setBusyId(taskId);
    try {
      await actionFn(taskId);
      setSuccess(successMessage);
      await loadTasks();
    } catch (err) {
      setError(err.message || "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="container page-section">
      <div className="page-header">
        <div>
          <h1>Volunteer Dashboard</h1>
          <p className="muted-text">
            Review assigned pickups, accept or decline tasks, and update delivery
            progress.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={loadTasks}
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

      <section className="card" aria-labelledby="volunteer-tasks-heading">
        <h2 id="volunteer-tasks-heading">My Assigned Pickups</h2>

        {loading ? (
          <p className="loading-state" role="status">
            Loading your pickup tasks...
          </p>
        ) : tasks.length === 0 ? (
          <div className="empty-state">
            <p>You have no pickup tasks assigned right now.</p>
            <p className="muted-text">
              An administrator will assign tasks to you when NGOs request food.
            </p>
          </div>
        ) : (
          <div className="item-list">
            {tasks.map((task) => {
              const isBusy = busyId === task._id;
              const isExpiredInTransit =
                Boolean(task.requiresAdminIntervention) ||
                task.food?.status === "Expired" ||
                (task.food?.expiresAt &&
                  new Date(task.food.expiresAt) <= new Date());
              return (
                <article key={task._id} className="item-card">
                  <div className="item-header">
                    <h3>{task.food?.foodName || "Food donation"}</h3>
                    <div className="badge-group">
                      {task.requiresAdminIntervention && (
                        <span className="badge badge-danger">
                          Intervention Required
                        </span>
                      )}
                      <StatusBadge status={task.status} />
                    </div>
                  </div>

                  <dl className="item-details">
                    <div>
                      <dt>Quantity</dt>
                      <dd>
                        {task.food?.quantity} {task.food?.unit}
                      </dd>
                    </div>
                    <div>
                      <dt>Pickup from (Donor)</dt>
                      <dd>
                        {task.donor?.name || "Donor"} — {task.food?.address || "—"}
                        {task.donor?.phone ? ` (${task.donor.phone})` : ""}
                      </dd>
                    </div>
                    <div>
                      <dt>Deliver to (NGO)</dt>
                      <dd>
                        {task.ngo?.name || "NGO"}
                        {task.ngo?.address ? ` — ${task.ngo.address}` : ""}
                        {task.ngo?.phone ? ` (${task.ngo.phone})` : ""}
                      </dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd>{formatDateTime(task.food?.expiresAt)}</dd>
                    </div>
                  </dl>

                  {(() => {
                    const { markers, hasPickupPoint, hasDropPoint } =
                      buildPickupMarkers(task);
                    if (markers.length === 0) {
                      return (
                        <p className="hint">
                          No map coordinates available for this pickup yet.
                        </p>
                      );
                    }
                    return (
                      <div className="pickup-map-block">
                        <MapView
                          markers={markers}
                          height="220px"
                          ariaLabel={`Map for ${task.food?.foodName || "pickup task"}`}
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

                  {task.status === "Assigned" && (
                    <div className="button-group">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            task._id,
                            pickupApi.acceptTask,
                            "Task accepted. Head to pickup location."
                          )
                        }
                      >
                        {isBusy ? "Working..." : "Accept Task"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={isBusy}
                        onClick={() => setConfirmDeclineTask(task)}
                      >
                        {isBusy ? "Working..." : "Decline Task"}
                      </button>
                    </div>
                  )}

                  {task.status === "Accepted" && (
                    <div className="button-group">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            task._id,
                            pickupApi.markPickedUp,
                            "Food marked as Picked Up."
                          )
                        }
                      >
                        {isBusy ? "Working..." : "Mark Picked Up"}
                      </button>
                    </div>
                  )}

                  {task.status === "Picked Up" && isExpiredInTransit && (
                    <p className="intervention-note" role="status">
                      {task.interventionReason ||
                        "Food expired before delivery and cannot be marked delivered. Flagged for admin intervention."}
                    </p>
                  )}

                  {task.status === "Picked Up" && !isExpiredInTransit && (
                    <div className="button-group">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            task._id,
                            pickupApi.markDelivered,
                            "Delivery marked as Delivered. Waiting for NGO confirmation."
                          )
                        }
                      >
                        {isBusy ? "Working..." : "Mark Delivered"}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmModal
        open={Boolean(confirmDeclineTask)}
        title="Decline pickup task"
        message={
          confirmDeclineTask
            ? `Decline pickup task for "${
                confirmDeclineTask.food?.foodName || "this food item"
              }"? It will return to Pending for admin reassignment.`
            : ""
        }
        confirmLabel="Decline Task"
        cancelLabel="Keep Task"
        confirming={Boolean(
          confirmDeclineTask && busyId === confirmDeclineTask._id
        )}
        onConfirm={async () => {
          if (!confirmDeclineTask) return;
          const taskId = confirmDeclineTask._id;
          await runAction(
            taskId,
            pickupApi.declineTask,
            "Task declined and returned to Pending."
          );
          setConfirmDeclineTask(null);
        }}
        onClose={() => setConfirmDeclineTask(null)}
      />
    </main>
  );
}
