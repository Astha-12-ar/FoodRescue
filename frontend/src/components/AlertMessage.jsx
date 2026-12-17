export default function AlertMessage({ type = "error", message, onDismiss }) {
  if (!message) return null;

  const isError = type === "error";
  return (
    <div
      className={`alert alert-${type}`}
      role={isError ? "alert" : "status"}
      aria-live="polite"
    >
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          className="alert-close"
          onClick={onDismiss}
          aria-label="Dismiss message"
        >
          ×
        </button>
      )}
    </div>
  );
}
