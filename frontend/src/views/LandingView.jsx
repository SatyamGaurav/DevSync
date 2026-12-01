import React, { useState } from 'react';
import { GeometryCanvas } from '../components/GeometryCanvas';
import { Typewriter } from '../components/Typewriter';
import { AuthModal } from '../components/AuthModal';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { DEVELOPERS } from './DashboardView';

export function LandingView({ onNavigate }) {
  const { user } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('signup');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNavScroll = (e, targetId) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    const target = document.getElementById(targetId);
    if (target) {
      const headerOffset = 76;
      const elementPosition = target.getBoundingClientRect().top;
      const offsetPosition = elementPosition + window.pageYOffset - headerOffset;
      window.scrollTo({
        top: offsetPosition,
        behavior: 'smooth'
      });
    }
  };

  const openAuth = (mode) => {
    if (user) {
      onNavigate('dashboard');
    } else {
      setAuthMode(mode);
      setAuthOpen(true);
    }
  };

  return (
    <div className="page-home">
      <div className="site-bg" aria-hidden="true" />

      {/* Site Header */}
      <header className="site-header" id="top">
        <div className="container header-content">
          <a
            className="brand"
            href="#top"
            onClick={e => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            aria-label="RotSac home"
          >
            <span className="brand-icon">
              <img src="/assets/original-logo.png" alt="RotSac original logo" />
            </span>
            <span className="brand-word">RotSac<span className="brand-period">.</span></span>
          </a>

          <nav className={`site-nav ${mobileMenuOpen ? 'is-open' : ''}`} id="primary-nav" aria-label="Primary navigation">
            <a href="#workspace" onClick={e => handleNavScroll(e, 'workspace')}>Workspace</a>
            <a href="#features" onClick={e => handleNavScroll(e, 'features')}>Capabilities</a>
            <a href="#about" onClick={e => handleNavScroll(e, 'about')}>About Us</a>

            <div className="mobile-nav-auth">
              {user ? (
                <button type="button" onClick={() => onNavigate('dashboard')}>Dashboard ↗</button>
              ) : (
                <>
                  <button type="button" onClick={() => openAuth('login')}>Log in</button>
                  <button type="button" className="mobile-nav-signup" onClick={() => openAuth('signup')}>
                    Sign up <span aria-hidden="true">↗</span>
                  </button>
                </>
              )}
            </div>
          </nav>

          <div className="header-auth">
            <button
              type="button"
              className="topbar-theme-toggle"
              onClick={toggleTheme}
              title={`Switch to ${isDark ? 'Light' : 'Dark'} mode`}
              style={{ marginRight: 6 }}
            >
              {isDark ? '☀️ Light' : '🌙 Dark'}
            </button>
            {user ? (
              <button
                className="header-signup"
                type="button"
                onClick={() => onNavigate('dashboard')}
              >
                Dashboard <span aria-hidden="true">↗</span>
              </button>
            ) : (
              <>
                <button
                  className="header-login"
                  type="button"
                  onClick={() => openAuth('login')}
                >
                  Log in
                </button>
                <button
                  className="header-signup"
                  type="button"
                  onClick={() => openAuth('signup')}
                >
                  Sign up <span aria-hidden="true">↗</span>
                </button>
              </>
            )}
          </div>

          <button
            className="menu-toggle"
            type="button"
            aria-label="Toggle menu"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            <span /><span />
          </button>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section className="hero container" aria-labelledby="hero-title">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="live-dot" /> ONE SPACE. EVERY POSSIBILITY. <span className="eyebrow-arrow">↗</span>
            </div>
            <h1 className="hero-title" id="hero-title">
              Ideas don't<br />belong in <span className="italic-outline">boxes.</span>
            </h1>
            <p className="hero-description">
              A thoughtful place for your code, your ideas, and the people you build with. Everything together, so you can <em>create without limits.</em>
            </p>
            <div className="hero-actions">
              <button
                className="button button-primary"
                type="button"
                onClick={() => user ? onNavigate('dashboard') : openAuth('signup')}
              >
                {user ? 'Open Workspace' : "Let's start building"} <span className="button-arrow" aria-hidden="true">↗</span>
              </button>
              <a className="text-link" href="#workspace" onClick={e => handleNavScroll(e, 'workspace')}>
                Take a look inside <span aria-hidden="true">↘</span>
              </a>
            </div>
            <div className="hero-signals" aria-label="RotSac workflow">
              <div><span>01</span><strong>WRITE</strong></div><i aria-hidden="true" />
              <div><span>02</span><strong>CONNECT</strong></div><i aria-hidden="true" />
              <div><span>03</span><strong>SHIP</strong></div>
            </div>
          </div>

          <div className="hero-art" aria-label="Animated rotating geometric shape with creative project ideas">
            <div className="art-halo" aria-hidden="true" />
            <div className="art-corner corner-tl" aria-hidden="true">+</div>
            <div className="art-corner corner-tr" aria-hidden="true">+</div>
            <div className="art-corner corner-bl" aria-hidden="true">+</div>
            <div className="art-corner corner-br" aria-hidden="true">+</div>
            <span className="art-index art-index-top">IDEA / MOTION</span>
            <span className="art-index art-index-bottom">FIG. 01 — IDEAS IN MOTION</span>
            <div className="orbit orbit-outer" aria-hidden="true" />
            <div className="orbit orbit-inner" aria-hidden="true" />
            <GeometryCanvas />
            <span className="floating-tag floating-tag-a"><span className="tiny-dot" /> CREATE / 001</span>
            <span className="floating-tag floating-tag-b">CONNECT / 002 <span aria-hidden="true">↗</span></span>
            <div className="type-terminal">
              <span className="terminal-prompt" aria-hidden="true">✳</span>
              <Typewriter />
            </div>
          </div>
        </section>

        {/* Workspace Preview Section */}
        <section className="workspace-section" id="workspace" aria-labelledby="workspace-title">
          <div className="container">
            <div className="section-heading">
              <div>
                <div className="section-label"><span className="label-square" /> [ 01 / WORKSPACE ]</div>
                <h2 id="workspace-title">Everything clicks<br />when it <span>connects.</span></h2>
              </div>
              <p>Less tab-switching. More building. Your editor, your projects, and your collaborators — right where they should be.</p>
            </div>

            <div className="workspace-window" aria-label="RotSac interface preview">
              <div className="window-topbar">
                <div className="window-dots" aria-hidden="true"><b /><b /><b /></div>
                <div className="window-title"><span className="window-logo">〈〉</span> rotsac / playground <span>—</span> project</div>
                <div className="window-top-right">WORKSPACE PREVIEW <span className="window-live-dot" /></div>
              </div>
              <div className="window-body">
                <aside className="window-sidebar">
                  <div className="mock-label">EXPLORER <span>···</span></div>
                  <div className="mock-repo">⌄ <span>ROT SAC / STARTER</span></div>
                  <div className="mock-file active"><span className="file-type js">JS</span> app.js</div>
                  <div className="mock-file"><span className="file-type css">#</span> styles.css</div>
                  <div className="mock-file"><span className="file-type md">↓</span> README.md</div>
                  <div className="mock-sidebar-separator" />
                  <div className="mock-label">PROJECT ACTIVITY</div>
                  <div className="mock-branch"><span>✳</span> Project timeline <small>● In sync</small></div>
                  <div className="mock-sidebar-bottom">◉ &nbsp; All systems ready</div>
                </aside>
                <div className="window-code">
                  <div className="code-tabs">
                    <div className="code-tab"><span className="file-type js">JS</span> app.js <span>×</span></div>
                    <span className="tab-actions">⌗ &nbsp; ···</span>
                  </div>
                  <div className="code-breadcrumb">src <span>/</span> app.js <span>/</span> <b>buildSomething</b></div>
                  <div className="code-lines" aria-hidden="true">
                    <div><span className="ln">01</span><span className="tok-purple">import</span> {'{'} <span className="tok-blue">creativity</span>, <span className="tok-blue">teamwork</span> {'}'} <span className="tok-purple">from</span> <span className="tok-orange">'rotsac'</span>;</div>
                    <div><span className="ln">02</span></div>
                    <div><span className="ln">03</span><span className="tok-gray">// Great things start together.</span></div>
                    <div><span className="ln">04</span><span className="tok-purple">const</span> <span className="tok-yellow">buildSomething</span> = <span className="tok-purple">async</span> () <span className="tok-purple">=&gt;</span> {'{'}</div>
                    <div><span className="ln">05</span>&nbsp; <span className="tok-purple">const</span> idea = <span className="tok-blue">await</span> <span className="tok-yellow">creativity</span>.<span className="tok-blue">spark</span>();</div>
                    <div><span className="ln">06</span>&nbsp; <span className="tok-purple">const</span> magic = <span className="tok-yellow">teamwork</span>.<span className="tok-blue">multiply</span>(idea);</div>
                    <div><span className="ln">07</span></div>
                    <div><span className="ln">08</span>&nbsp; <span className="tok-purple">return</span> magic.<span className="tok-blue">ship</span>({'{'}</div>
                    <div><span className="ln">09</span>&nbsp;&nbsp; <span className="tok-orange">message</span>: <span className="tok-green">'Made with RotSac ✦'</span>,</div>
                    <div><span className="ln">10</span>&nbsp;&nbsp; <span className="tok-orange">future</span>: <span className="tok-purple">true</span></div>
                    <div><span className="ln">11</span>&nbsp; {'}'});</div>
                    <div><span className="ln">12</span>{'}'};</div>
                    <div><span className="ln">13</span></div>
                    <div><span className="ln">14</span><span className="tok-yellow">buildSomething</span>();<span className="code-caret" /></div>
                  </div>
                  <div className="editor-terminal">
                    <div className="editor-terminal-head">⌄ &nbsp; PROJECT NOTES <span>✳ &nbsp; ···</span></div>
                    <p><span>✳</span> Instant execution: JavaScript in Web Worker (&lt;3ms), Python warm Pyodide, C++/C/Go/Rust fast native runner.</p>
                    <p className="terminal-success">✓ Workspace ready to create.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section className="features container" id="features" aria-labelledby="features-title">
          <div className="section-heading">
            <div>
              <div className="section-label"><span className="label-square" /> [ 02 / CAPABILITIES ]</div>
              <h2 id="features-title">Engineered for focus.<br />Built for <span>flow.</span></h2>
            </div>
            <p>Every interaction is designed to get out of your way and let your best work happen naturally.</p>
          </div>

          <div className="feature-grid">
            <div className="feature-card">
              <span className="feature-icon">⚡</span>
              <h3>Instant Code Execution</h3>
              <p>In-browser Web Worker execution for JavaScript (&lt;3ms), warm cached Pyodide for Python, and local high-speed native compilers for C++, C, Java, Go and Rust.</p>
            </div>

            <div className="feature-card">
              <span className="feature-icon">◎</span>
              <h3>Human-Readable Member IDs</h3>
              <p>Collaborate smoothly by inviting members via their readable ID like <code>alex_024156</code>. Role-based access with Accept/Decline invitations.</p>
            </div>

            <div className="feature-card">
              <span className="feature-icon">⌨</span>
              <h3>Intelligent Autocomplete</h3>
              <p>Full keyboard-friendly symbol, keyword, and builtin completions across Python, JavaScript, C++, Java, Go, Rust, HTML, and CSS.</p>
            </div>

            <div className="feature-card">
              <span className="feature-icon">↶</span>
              <h3>Immutable Revisions</h3>
              <p>Every save captures a snapshot with custom notes. Easily inspect past states and restore any revision with one click.</p>
            </div>

            <div className="feature-card">
              <span className="feature-icon">▦</span>
              <h3>VS Code-Style File Tree</h3>
              <p>Hierarchical folders, nested file creation, rename, and trash management with preserved history.</p>
            </div>

            <div className="feature-card">
              <span className="feature-icon">🔒</span>
              <h3>Hardened Sandboxing</h3>
              <p>Secure execution environment with memory caps, CPU throttles, strict timeouts, and clean ephemeral directory cleanup.</p>
            </div>
          </div>
        </section>

        {/* About Us & Engineering Team */}
        <section className="about-section container" id="about" style={{ marginTop: '100px', marginBottom: '100px' }}>
          <div className="section-head" style={{ marginBottom: '48px' }}>
            <p className="kicker" style={{ letterSpacing: '2px' }}>ABOUT US / CORE TEAM</p>
            <h2 style={{ fontSize: 'clamp(36px, 4.5vw, 56px)' }}>The engineers behind <em>RotSac.</em></h2>
            <p className="subtitle" style={{ maxWidth: '640px' }}>
              Built by passionate engineers dedicated to delivering lightning-fast code execution, real-time collaboration, and an exceptional developer experience.
            </p>
          </div>

          <div className="about-portrait-list">
            {DEVELOPERS.map(dev => (
              <div key={dev.name} className="dev-portrait-card">
                {/* Left: Big portrait photo frame */}
                <div className="dev-portrait-left">
                  <div className="dev-portrait-photo-box">
                    <div className="dev-portrait-avatar-placeholder">
                      <span className="dev-portrait-monogram">{dev.initials}</span>
                      <span className="dev-portrait-watermark">ROTSAC CORE</span>
                    </div>
                  </div>
                  <span className="dev-portrait-tag-pill">{dev.tag}</span>
                </div>

                {/* Right: Details of that person */}
                <div className="dev-portrait-right">
                  <span className="dev-portrait-eyebrow">[ {dev.tag.toUpperCase()} ]</span>
                  <h3 className="dev-portrait-name">{dev.name}</h3>
                  <div className="dev-portrait-role">{dev.role}</div>
                  <p className="dev-portrait-bio">{dev.bio}</p>
                  
                  <div className="dev-portrait-skills-block">
                    <span className="skills-heading">CORE COMPETENCIES & STACK:</span>
                    <div className="dev-skills-row">
                      {dev.skills.map(s => (
                        <span key={s} className="dev-skill-pill-bw">{s}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="site-footer container">
        <div className="footer-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 24 }}>
          <div>
            <div className="footer-brand">
              <img src="/assets/original-logo.png" alt="RotSac logo" width="28" height="28" />
              <span>RotSac.</span>
            </div>
            <p className="footer-note" style={{ maxWidth: 360, marginTop: 8 }}>
              A thoughtful, high-performance workspace to write code, collaborate seamlessly, and ship great software.
            </p>
          </div>

          <div>
            <h5 style={{ fontFamily: 'var(--mono)', fontSize: 11, textTransform: 'uppercase', marginBottom: 12, color: '#65756b' }}>
              Connect With Us
            </h5>
            <div className="social-links-row">
              <a href="https://facebook.com" target="_blank" rel="noopener noreferrer" className="social-link-btn">
                <span className="social-icon">f</span> Facebook
              </a>
              <a href="https://instagram.com" target="_blank" rel="noopener noreferrer" className="social-link-btn">
                <span className="social-icon">📷</span> Instagram
              </a>
              <a href="https://github.com" target="_blank" rel="noopener noreferrer" className="social-link-btn">
                <span className="social-icon">🐙</span> GitHub
              </a>
              <a href="https://linkedin.com" target="_blank" rel="noopener noreferrer" className="social-link-btn">
                <span className="social-icon">in</span> LinkedIn
              </a>
              <a href="https://twitter.com" target="_blank" rel="noopener noreferrer" className="social-link-btn">
                <span className="social-icon">𝕏</span> Twitter/X
              </a>
            </div>
          </div>
        </div>

        <div className="footer-bottom" style={{ borderTop: '1px solid var(--line, #e1e7de)', paddingTop: 18, marginTop: 24 }}>
          <span>&copy; {new Date().getFullYear()} RotSac. Developed by Satyam Gaurav, Anurag Verma, Shivam Gupta & Vinay.</span>
          <span>Made for creators ✳</span>
        </div>
      </footer>

      {/* Auth Modal */}
      <AuthModal
        isOpen={authOpen}
        initialMode={authMode}
        onClose={() => setAuthOpen(false)}
        onSuccess={() => onNavigate('dashboard')}
      />
    </div>
  );
}
