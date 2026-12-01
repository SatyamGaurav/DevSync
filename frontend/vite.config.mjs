import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig(({ command, mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  if (command === 'build') {
    const missing = ['VITE_FIREBASE_API_KEY','VITE_FIREBASE_AUTH_DOMAIN','VITE_FIREBASE_PROJECT_ID','VITE_FIREBASE_APP_ID'].filter(key => !env[key] || env[key].includes('YOUR_'));
    if (missing.length) throw new Error('Missing Firebase configuration: ' + missing.join(', '));
    if (process.env.NETLIFY === 'true' && !/^https:\/\//.test(env.VITE_API_BASE_URL || '')) throw new Error('Set VITE_API_BASE_URL to the HTTPS backend origin on Netlify.');
  }
  return {
  plugins: [react()],
  root: '.',
  publicDir: 'public',
  server: {
    port: 5173,
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups' },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src')
    }
  }
  };
});
