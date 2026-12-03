// RotSac React Firebase client & fallback store
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  updateProfile,
  sendPasswordResetEmail,
  deleteUser
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  collection,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
  writeBatch,
  runTransaction,
  onSnapshot
} from 'firebase/firestore';

export const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID
};

export const isFirebaseConfigured = ['apiKey', 'authDomain', 'projectId', 'appId'].every(
  k => typeof config[k] === 'string' && config[k].trim() !== '' && !config[k].includes('YOUR_')
);

if (import.meta.env.PROD && !isFirebaseConfigured) throw new Error('Firebase configuration is missing. Set VITE_FIREBASE_* variables and rebuild.');

export const app = isFirebaseConfigured
  ? (getApps().length ? getApp() : initializeApp(config))
  : null;

export const auth = app ? getAuth(app) : null;
export const db = app ? getFirestore(app) : null;

if (import.meta.env.DEV && config.projectId === 'demo-rotsac' && auth && db) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8086);
}


export {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  updateProfile,
  sendPasswordResetEmail,
  deleteUser,
  doc,
  collection,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
  writeBatch,
  runTransaction,
  onSnapshot
};

// Firestore reference helpers
export const nodeRef = (pid, nid) => doc(db, 'projects', pid, 'nodes', nid);
export const projectRef = pid => doc(db, 'projects', pid);
export const memberRef = (pid, uid) => doc(db, 'projects', pid, 'members', uid);
export const myProjectRef = (uid, pid) => doc(db, 'users', uid, 'projectRefs', pid);
export const invitesRef = pid => collection(db, 'projects', pid, 'invites');
export const filesRef = pid => collection(db, 'projects', pid, 'nodes');
export const membersRef = pid => collection(db, 'projects', pid, 'members');
export const activityRef = pid => collection(db, 'projects', pid, 'activities');
export const versionsRef = (pid, nid) => collection(db, 'projects', pid, 'nodes', nid, 'versions');

export const niceDate = ts => {
  if (!ts) return 'Just now';
  if (ts.toDate) return ts.toDate().toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
  if (ts instanceof Date) return ts.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
  return 'Just now';
};

export const relativeDate = ts => {
  if (!ts) return 'just now';
  const date = ts.toDate ? ts.toDate() : (ts instanceof Date ? ts : new Date(ts));
  const delta = Math.max(0, Date.now() - date.getTime());
  const m = Math.floor(delta / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return niceDate(ts);
};

export const initials = name => {
  return (name || 'RS')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(s => s[0]?.toUpperCase())
    .join('') || 'RS';
};

export const languageOptions = [
  ['javascript', 'JavaScript', '.js'],
  ['typescript', 'TypeScript', '.ts'],
  ['python', 'Python', '.py'],
  ['cpp', 'C++', '.cpp'],
  ['c', 'C', '.c'],
  ['java', 'Java', '.java'],
  ['html', 'HTML / CSS', '.html'],
  ['go', 'Go', '.go'],
  ['rust', 'Rust', '.rs'],
  ['other', 'Other', '.txt']
];

export const safeFilename = name =>
  /^[^\\/\x00-\x1f]{1,80}$/.test((name || '').trim()) && !['.', '..'].includes((name || '').trim());

export const escapeHtml = value =>
  String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

export const errorMessage = err => {
  if (err?.code === 'permission-denied') return 'Access denied. Check your membership and Firestore security rules.';
  if (err?.code === 'failed-precondition') return 'A Firestore index or configuration is missing. See the console.';
  if (err?.code === 'unavailable') return 'The database is temporarily offline. Check your connection.';
  return err?.message || 'An unexpected error occurred.';
};

export const starterFile = language => {
  const templates = {
    javascript: ['src/index.js', `// Welcome to RotSac React Workspace\n\nfunction main() {\n  console.log("Hello from RotSac React!");\n}\n\nmain();\n`],
    typescript: ['src/index.ts', `// Welcome to your TypeScript workspace.\n\nconst greet = (name: string): string => \`Hello, \${name}!\`;\nconsole.log(greet('RotSac'));\n`],
    python: ['src/main.py', `# Welcome to RotSac\n\ndef main():\n    print('Hello, RotSac Python!')\n\nif __name__ == '__main__':\n    main()\n`],
    cpp: ['src/main.cpp', `#include <iostream>\n\nint main() {\n    std::cout << "Hello, RotSac C++!" << std::endl;\n    return 0;\n}\n`],
    c: ['src/main.c', `#include <stdio.h>\n\nint main() {\n    printf("Hello, RotSac C!\\n");\n    return 0;\n}\n`],
    java: ['src/Main.java', `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, RotSac Java!");\n    }\n}\n`],
    html: ['src/index.html', `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>Made with RotSac</title>\n  <style>\n    body { font-family: sans-serif; display: grid; place-items: center; min-height: 80vh; }\n    h1 { color: #1e2520; }\n  </style>\n</head>\n<body>\n  <h1>Hello, RotSac!</h1>\n  <p>Live sandbox preview</p>\n</body>\n</html>\n`],
    go: ['src/main.go', `package main\n\nimport "fmt"\n\nfunc main() {\n    fmt.Println("Hello, RotSac Go!")\n}\n`],
    rust: ['src/main.rs', `fn main() {\n    println!("Hello, RotSac Rust!");\n}\n`],
    other: ['src/README.txt', `Welcome to RotSac!\n\nStart building something wonderful.\n`]
  };
  return templates[language] || templates.other;
};
