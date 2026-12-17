import { Navigate } from "react-router-dom";
import { getDashboardPath } from "../context/authHelpers";
import { useAuth } from "../context/useAuth";

export default function ProtectedRoute({ allowedRoles, children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="container page-section">
        <p className="loading-state" role="status" aria-live="polite">
          Checking session...
        </p>
      </div>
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
