import { Link } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout';

export default function ForgotPasswordPage() {
  return <AuthLayout><section className="auth-card">
    <div className="auth-card-heading"><p className="auth-eyebrow">ACCOUNT ACCESS</p><h1>Password reset</h1><p className="auth-description">Sign in with your existing account password.</p></div>
    <p className="auth-message auth-message--notice" role="status">Account password reset is not available yet.</p>
    <div className="auth-links"><Link to="/">Back to sign in</Link></div>
  </section></AuthLayout>;
}
