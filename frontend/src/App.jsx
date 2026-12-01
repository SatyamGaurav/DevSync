import React, { useState, useEffect, useCallback } from 'react';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ThemeProvider } from './context/ThemeContext';
import { LandingView } from './views/LandingView';
import { DashboardView } from './views/DashboardView';
import { WorkspaceView } from './views/WorkspaceView';
import { prewarmPyodide } from './runner/codeRunner';

export function App() {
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

    // Warm Pyodide in background
    setTimeout(() => {
      prewarmPyodide();
    }, 1500);

    return () => {
      window.removeEventListener('popstate', resolveRouteFromUrl);
    };
  }, [resolveRouteFromUrl]);

  const handleNavigate = (view) => {
    setCurrentView(view);
    if (view === 'landing') {
      window.history.pushState({}, '', '/');
    } else if (view === 'dashboard') {
      window.history.pushState({}, '', '/dashboard.html');
    }
  };

  const handleOpenProject = (id) => {
    setActiveProjectId(id);
    setCurrentView('workspace');
    window.history.pushState({}, '', `/project.html?id=${encodeURIComponent(id)}`);
  };

  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          {currentView === 'landing' && (
            <LandingView onNavigate={handleNavigate} />
          )}
          {currentView === 'dashboard' && (
            <DashboardView
              onNavigate={handleNavigate}
              onOpenProject={handleOpenProject}
            />
          )}
          {currentView === 'workspace' && (
            <WorkspaceView
              projectId={activeProjectId}
              onNavigate={handleNavigate}
            />
          )}
        </ToastProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
export default App;
