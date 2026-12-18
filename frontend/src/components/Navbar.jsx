import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getDashboardPath } from "../context/authHelpers";
import { useAuth } from "../context/useAuth";
import { useSocket } from "../context/useSocket";
import { formatDateTime } from "../utils/dateFormat";

const ROLE_LABELS = {
  donor: "Donor",
  ngo: "NGO",
  volunteer: "Volunteer",
  admin: "Admin"
};

export default function Navbar() {
  const { user, logout } = useAuth();
  const {
    notifications,
    unreadCount,
    loadingNotifications,
    markAsRead,
    markAllAsRead,
    refreshNotifications
  } = useSocket();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!menuOpen) return undefined;

    function handleOutsideClick(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  function handleLogout() {
    setMenuOpen(false);
    logout();
    navigate("/login");
  }

  function toggleMenu() {
    const nextOpen = !menuOpen;
    setMenuOpen(nextOpen);
    if (nextOpen) {
      refreshNotifications();
    }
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
              <div className="notification-menu" ref={menuRef}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm bell-button"
                  aria-label={
                    unreadCount > 0
                      ? `Notifications, ${unreadCount} unread`
                      : "Notifications"
                  }
                  aria-expanded={menuOpen}
                  aria-haspopup="true"
                  onClick={toggleMenu}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  </svg>
                  {unreadCount > 0 && (
                    <span className="bell-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
                  )}
                </button>

                {menuOpen && (
                  <div
                    className="notification-dropdown"
                    role="region"
                    aria-label="Notifications list"
                  >
                    <div className="notification-dropdown-header">
                      <strong>Notifications</strong>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={markAllAsRead}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>

                    {loadingNotifications && notifications.length === 0 ? (
                      <p className="muted-text notification-empty">
                        Loading notifications...
                      </p>
                    ) : notifications.length === 0 ? (
                      <p className="muted-text notification-empty">
                        No notifications yet.
                      </p>
                    ) : (
                      <ul className="notification-list">
                        {notifications.map((item) => (
                          <li key={item._id}>
                            <button
                              type="button"
                              className={`notification-item ${
                                item.read ? "" : "unread"
                              }`}
                              onClick={() => {
                                if (!item.read) {
                                  markAsRead(item._id);
                                }
                              }}
                            >
                              <span className="notification-message">
                                {item.message}
                              </span>
                              <span className="notification-time">
                                {formatDateTime(item.createdAt)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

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
