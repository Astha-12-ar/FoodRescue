const STATUS_VARIANTS = {
  Available: "success",
  Reserved: "warning",
  Collected: "info",
  Delivered: "info",
  Completed: "success",
  Pending: "warning",
  Assigned: "info",
  Accepted: "info",
  "Picked Up": "info",
  Rejected: "danger",
  Cancelled: "muted",
  Expired: "danger"
};

export default function StatusBadge({ status }) {
  const variant = STATUS_VARIANTS[status] || "muted";
  return <span className={`badge badge-${variant}`}>{status}</span>;
}
