import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { api } from "../api";
import AuthLayout from "../components/AuthLayout";

function CreateAccountPage() {
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleRegister(e) {
    e.preventDefault();

    setError("");
    setLoading(true);

    try {
      const data = await api.register(
        email.trim(),
        password
      );

      sessionStorage.setItem("token", data.token);
      sessionStorage.setItem("email", data.email);

      navigate("/success", { viewTransition: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout>
      <form className="auth-card" onSubmit={handleRegister} aria-busy={loading}>
        <div className="auth-card-heading"><p className="auth-eyebrow">GET STARTED</p><h1>Create account</h1><p className="auth-description">Make yourself at home with BreakerSense.</p></div>

        <label className="auth-field" htmlFor="register-email">
          Email
          <input
            id="register-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </label>

        <label className="auth-field" htmlFor="register-password">
          Password
          <input
            id="register-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
              maxLength={128}
            minLength={8}
            required
          />
        </label>

        <p className="auth-password-hint">Use at least 8 characters.</p>

        {error && <p className="auth-message auth-message--error" role="alert">{error}</p>}

        <button className="auth-submit" type="submit" disabled={loading}>
          {loading ? "Creating account..." : "Create account"}
        </button>

        <p className="auth-links">
          Already have an account?{" "}
          <Link to="/" viewTransition>Back to sign in</Link>
        </p>
      </form>
    </AuthLayout>
  );
}

export default CreateAccountPage;
