import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ThemeProvider } from './context/ThemeContext';
import { LandingView } from './views/LandingView';
import { loadEditorAssets } from './services/editorAssets';

const DashboardView = lazy(() => import('./views/DashboardView').then(module => ({ default: module.DashboardView })));
const WorkspaceView = lazy(() => Promise.all([import('./views/WorkspaceView'), loadEditorAssets()])
  .then(([module]) => ({ default: module.WorkspaceView })));

export function App() {
  return <ThemeProvider><AuthProvider><ToastProvider><Routes /></ToastProvider></AuthProvider></ThemeProvider>;
}

function Routes() {
  const { user, loading } = useAuth();
  const [currentView, setCurrentView] = useState('landing'); // 'landing' | 'dashboard' | 'workspace'
  const [activeProjectId, setActiveProjectId] = useState(null);

  // Parse route from URL on mount & popstate
  const resolveRouteFromUrl = useCallback(() => {
    const pathname = window.location.pathname;
    const searchParams = new URLSearchParams(window.location.search);
    const pid = searchParams.get('id');

    if (pid || pathname.includes('project')) {
      setActiveProjectId(pid || 'demo123456');
      setCurrentView('workspace');
    } else if (pathname.includes('dashboard')) {
      setCurrentView('dashboard');
    } else {
      setCurrentView('landing');
    }
  }, []);

  useEffect(() => {
    resolveRouteFromUrl();
    window.addEventListener('popstate', resolveRouteFromUrl);

    return () => {
      window.removeEventListener('popstate', resolveRouteFromUrl);
    };
  }, [resolveRouteFromUrl]);

  const handleNavigate = useCallback((view) => {
    setCurrentView(view);
    if (view === 'landing') {
      window.history.pushState({}, '', '/');
    } else if (view === 'dashboard') {
      window.history.pushState({}, '', '/dashboard.html');
    }
  }, []);

  const handleOpenProject = (id) => {
    setActiveProjectId(id);
    setCurrentView('workspace');
    window.history.pushState({}, '', `/project.html?id=${encodeURIComponent(id)}`);
  };

  if (loading) return <p role="status">Checking your account…</p>;
  const view = user ? currentView : 'landing';
  if (view === 'landing') return <LandingView onNavigate={handleNavigate} />;
  return (
    <Suspense fallback={<p role="status">Loading workspace…</p>}>
      {view === 'dashboard'
        ? <DashboardView onNavigate={handleNavigate} onOpenProject={handleOpenProject} />
        : <WorkspaceView projectId={activeProjectId} onNavigate={handleNavigate} />}
    </Suspense>
  );
}
export default App;
