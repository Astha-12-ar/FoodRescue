import { Link, useNavigate } from "react-router-dom";
import { getDashboardPath } from "../context/authHelpers";
import { useAuth } from "../context/useAuth";

const ROLE_LABELS = {
  donor: "Donor",
  ngo: "NGO",
  volunteer: "Volunteer",
  admin: "Admin"
};

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate("/login");
  }

  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link to={user ? getDashboardPath(user.role) : "/"} className="brand">
          <span className="brand-mark" aria-hidden="true">
            FR
          </span>
          <span className="brand-text">FoodRescue</span>
        </Link>

        <nav className="nav-actions" aria-label="Primary navigation">
          {user ? (
            <>
              <span className="user-pill">
                <strong>{user.name}</strong>
                <span className="role-tag">{ROLE_LABELS[user.role] || user.role}</span>
              </span>
              <Link to={getDashboardPath(user.role)} className="btn btn-secondary btn-sm">
                Dashboard
              </Link>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleLogout}
              >
                Log out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-outline btn-sm">
                Log in
              </Link>
              <Link to="/register" className="btn btn-primary btn-sm">
                Register
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
