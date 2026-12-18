import { useEffect, useId, useRef } from "react";

export default function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Go back",
  confirming = false,
  onConfirm,
  onClose
}) {
  const dialogRef = useRef(null);
  const cancelBtnRef = useRef(null);
  const invokerRef = useRef(null);
  const submittingRef = useRef(false);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      submittingRef.current = false;
      if (!dialog.open) {
        invokerRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        dialog.showModal();
        cancelBtnRef.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleDialogClose() {
    submittingRef.current = false;
    onClose?.();
    const invoker = invokerRef.current;
    invokerRef.current = null;
    if (invoker && invoker.isConnected) {
      invoker.focus();
    }
  }

  function handleCancelEvent(event) {
    if (confirming || submittingRef.current) {
      event.preventDefault();
    }
  }

  async function handleConfirmClick() {
    if (confirming || submittingRef.current) return;
    submittingRef.current = true;
    try {
      await onConfirm?.();
    } finally {
      submittingRef.current = false;
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      closedby={confirming ? "none" : "any"}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={handleCancelEvent}
      onClose={handleDialogClose}
    >
      <div className="confirm-dialog-body">
        <h1 id={titleId} className="confirm-dialog-title">
          {title}
        </h1>
        <p id={descId} className="confirm-dialog-message">
          {message}
        </p>
        <div className="confirm-dialog-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => dialogRef.current?.close()}
            disabled={confirming}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={handleConfirmClick}
            disabled={confirming}
          >
            {confirming ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
