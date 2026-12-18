import { Navigate } from "react-router-dom";
import { getDashboardPath } from "../context/authHelpers";
import { useAuth } from "../context/useAuth";

export function SessionErrorScreen({ message, onRetry, onLogout }) {
  return (
    <main className="container page-section">
      <section className="card pending-card" role="alert">
        <h1>Couldn&apos;t verify your session</h1>
        <p className="muted-text">
          {message || "Unable to reach the server. Please try again."}
        </p>
        <div className="button-group">
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            Retry
          </button>
          <button type="button" className="btn btn-outline" onClick={onLogout}>
            Log out
          </button>
        </div>
      </section>
    </main>
  );
}

export default function ProtectedRoute({ allowedRoles, children }) {
  const { user, loading, sessionError, refreshUser, logout } = useAuth();

  if (loading) {
    return (
      <div className="container page-section">
        <p className="loading-state" role="status" aria-live="polite">
          Checking session...
        </p>
      </div>
    );
  }

  if (sessionError) {
    return (
      <SessionErrorScreen
        message={sessionError}
        onRetry={refreshUser}
        onLogout={logout}
      />
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={getDashboardPath(user.role)} replace />;
  }

  return children;
}
