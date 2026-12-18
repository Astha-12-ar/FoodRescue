import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import Navbar from "./components/Navbar";
import ProtectedRoute, { SessionErrorScreen } from "./components/ProtectedRoute";
import { AuthProvider } from "./context/AuthContext";
import { SocketProvider } from "./context/SocketContext";
import { getDashboardPath } from "./context/authHelpers";
import { useAuth } from "./context/useAuth";
import AdminDashboard from "./pages/AdminDashboard";
import DonorDashboard from "./pages/DonorDashboard";
import LoginPage from "./pages/LoginPage";
import NgoDashboard from "./pages/NgoDashboard";
import RegisterPage from "./pages/RegisterPage";
import VolunteerDashboard from "./pages/VolunteerDashboard";

function HomePage() {
  const { user, loading, sessionError, refreshUser, logout } = useAuth();

  if (loading) {
    return (
      <main className="container page-section">
        <p className="loading-state" role="status">
          Loading FoodRescue...
        </p>
      </main>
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

  if (user) {
    return <Navigate to={getDashboardPath(user.role)} replace />;
  }

  return (
    <main className="container page-section">
      <section className="hero-card">
        <h1>Rescue surplus food, nourish communities.</h1>
        <p className="hero-subtitle">
          FoodRescue connects food donors, verified NGOs, and local volunteers so
          fresh surplus food reaches people who need it before it goes to waste.
        </p>
        <div className="button-group">
          <Link to="/register" className="btn btn-primary">
            Get Started
          </Link>
          <Link to="/login" className="btn btn-outline">
            Log in
          </Link>
        </div>
      </section>

      <section className="role-grid" aria-label="How FoodRescue works">
        <article className="card">
          <h2>Donors</h2>
          <p className="muted-text">
            Post surplus meals or groceries with pickup location and expiry time, and
            edit or cancel available listings anytime.
          </p>
        </article>
        <article className="card">
          <h2>NGOs</h2>
          <p className="muted-text">
            Once approved by an admin, browse unexpired donations, reserve food, and
            confirm delivery receipt.
          </p>
        </article>
        <article className="card">
          <h2>Volunteers</h2>
          <p className="muted-text">
            Accept assigned pickups, collect food from donors, and mark deliveries
            complete.
          </p>
        </article>
      </section>
    </main>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <div className="app-shell">
          <Navbar />
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route
              path="/donor"
              element={
                <ProtectedRoute allowedRoles={["donor"]}>
                  <DonorDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/ngo"
              element={
                <ProtectedRoute allowedRoles={["ngo"]}>
                  <NgoDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin"
              element={
                <ProtectedRoute allowedRoles={["admin"]}>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/volunteer"
              element={
                <ProtectedRoute allowedRoles={["volunteer"]}>
                  <VolunteerDashboard />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </div>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
