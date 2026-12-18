import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { authApi } from "../api/api";
import AlertMessage from "../components/AlertMessage";
import LocationPickerFields from "../components/LocationPickerFields";
import { getDashboardPath } from "../context/authHelpers";
import { useAuth } from "../context/useAuth";
import { buildGeoJsonPoint } from "../utils/locationHelpers";

const ROLE_OPTIONS = [
  { value: "donor", label: "Donor (share surplus food)" },
  { value: "ngo", label: "NGO (request & distribute food)" },
  { value: "volunteer", label: "Volunteer (pick up & deliver food)" }
];

export default function RegisterPage() {
  const { user } = useAuth();

  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "donor",
    phone: "",
    address: "",
    latitude: "",
    longitude: ""
  });
  const [showPassword, setShowPassword] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  if (user) {
    return <Navigate to={getDashboardPath(user.role)} replace />;
  }

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (form.password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    const locationResult = buildGeoJsonPoint(form.latitude, form.longitude);
    if (locationResult.error) {
      setError(locationResult.error);
      return;
    }

    setSubmitting(true);
    try {
      const data = await authApi.register({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        phone: form.phone.trim(),
        address: form.address.trim(),
        ...(locationResult.location ? { location: locationResult.location } : {})
      });
      setSuccess(data.message || "Registered successfully. You can now log in.");
      setFormKey((prev) => prev + 1);
      setForm({
        name: "",
        email: "",
        password: "",
        role: "donor",
        phone: "",
        address: "",
        latitude: "",
        longitude: ""
      });
    } catch (err) {
      setError(err.message || "Registration failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="container auth-wrapper">
      <section className="card auth-card" aria-labelledby="register-heading">
        <h1 id="register-heading">Create your account</h1>
        <p className="muted-text">
          Join FoodRescue as a donor, NGO, or volunteer. NGO accounts require admin
          approval before requesting food.
        </p>

        <AlertMessage type="error" message={error} onDismiss={() => setError("")} />
        <AlertMessage type="success" message={success} onDismiss={() => setSuccess("")} />

        <form key={formKey} onSubmit={handleSubmit} className="form-stack">
          <div className="field">
            <label htmlFor="reg-name">Full name / Organization name</label>
            <input
              id="reg-name"
              name="name"
              type="text"
              autoComplete="name"
              required
              value={form.name}
              onChange={(e) => updateField("name", e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-email">Email address</label>
            <input
              id="reg-email"
              name="email"
              type="email"
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={form.email}
              onChange={(e) => updateField("email", e.target.value)}
            />
          </div>

          <div className="field">
            <div className="label-row">
              <label htmlFor="reg-password">Password</label>
              <button
                type="button"
                className="text-button"
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
              >
                {showPassword ? "Hide" : "Show"} password
              </button>
            </div>
            <span id="reg-password-hint" className="hint">
              Minimum 8 characters.
            </span>
            <input
              id="reg-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              minLength={8}
              aria-describedby="reg-password-hint"
              required
              value={form.password}
              onChange={(e) => updateField("password", e.target.value)}
            />
          </div>

          <fieldset className="role-fieldset">
            <legend>Account role</legend>
            <div className="radio-list">
              {ROLE_OPTIONS.map((option) => (
                <label key={option.value} className="radio-option">
                  <input
                    type="radio"
                    name="role"
                    value={option.value}
                    checked={form.role === option.value}
                    onChange={(e) => updateField("role", e.target.value)}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="field">
            <label htmlFor="reg-phone">Phone number</label>
            <input
              id="reg-phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              value={form.phone}
              onChange={(e) => updateField("phone", e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-address">Address</label>
            <textarea
              id="reg-address"
              name="address"
              rows={2}
              autoComplete="street-address"
              value={form.address}
              onChange={(e) => updateField("address", e.target.value)}
            />
          </div>

          <LocationPickerFields
            idPrefix="reg"
            label="Coordinates (optional, recommended for NGOs)"
            latitude={form.latitude}
            longitude={form.longitude}
            disabled={submitting}
            onChange={({ latitude, longitude }) =>
              setForm((prev) => ({ ...prev, latitude, longitude }))
            }
          />

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Creating account..." : "Create account"}
          </button>
        </form>

        <p className="auth-footer">
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </section>
    </main>
  );
}
