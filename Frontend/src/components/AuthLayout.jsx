import { Link } from 'react-router-dom';
import { ThemeToggle } from './ThemePicker';
import '../pages/AuthPage.css';

export default function AuthLayout({ children }) {
  return <div className="auth-page">
    <aside className="auth-story" aria-label="BreakerSense">
      <header className="auth-header">
        <Link className="auth-brand" to="/" aria-label="BreakerSense home">
          <img className="auth-brand__mark" src="/brand/breakersense-logo.png" alt="" width="39" height="39"/>
          <span>BreakerSense</span>
        </Link>
      </header>
      <div className="auth-story-body">
        <div className="auth-illustration" aria-hidden="true">
          <svg viewBox="0 0 380 220" fill="none">
            <path d="M0 110h81a24 24 0 0 0 24-24V64a24 24 0 0 1 24-24h36M0 155h106a25 25 0 0 0 25-25v-20h34M216 110h51a25 25 0 0 1 25 25v20h88M216 64h76a25 25 0 0 1 25 25v21h63" stroke="currentColor" strokeWidth="1.2"/>
            <circle cx="190" cy="110" r="66" stroke="currentColor" strokeOpacity=".25"/>
            <rect x="161" y="65" width="58" height="90" rx="14" fill="#163e4b" stroke="currentColor" strokeWidth="1.5"/>
            <path d="M180 82h20m-20 56h20m-7-43-14 20h13l-4 14 14-20h-13l4-14Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
            <circle cx="81" cy="110" r="4" fill="currentColor"/><circle cx="292" cy="155" r="4" fill="currentColor"/>
            <circle cx="317" cy="110" r="4" fill="currentColor"/><circle cx="131" cy="110" r="4" fill="currentColor"/>
          </svg>
        </div>
        <p className="auth-eyebrow">YOUR ENERGY, SIMPLIFIED</p>
        <h2>Energy insight.<br/>Confident control.</h2>
        <p className="auth-story-description">See what’s running, track your energy and manage your circuits in one place.</p>
        <div className="auth-story-features"><span>Monitor</span><i/><span>Understand</span><i/><span>Control</span></div>
      </div>
      <p className="auth-story-footer">A clearer connection to your home.</p>
    </aside>
    <div className="auth-content">
      <div className="auth-toolbar"><ThemeToggle/></div>
      <main className="auth-main">{children}</main>
      <footer className="auth-footer">BreakerSense <span>Energy insight. Confident control.</span></footer>
    </div>
  </div>;
}
