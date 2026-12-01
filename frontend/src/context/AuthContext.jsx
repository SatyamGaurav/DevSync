import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  auth,
  db,
  isFirebaseConfigured,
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
  getDoc,
  setDoc,
  serverTimestamp
} from '../services/firebase';
import { apiFetch } from '../services/api';

const AuthContext = createContext(null);

const DEMO_STORAGE_KEY = 'rotsac-dev-user';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [memberId, setMemberId] = useState(null);
  const [loading, setLoading] = useState(true);

  // Fetch or initialize memberId from backend
  const fetchMemberId = useCallback(async (currentUser) => {
    if (!currentUser) {
      setMemberId(null);
      return;
    }
    try {
      const data = await apiFetch('/api/me');
      if (data?.memberId) {
        setMemberId(data.memberId);
        return data.memberId;
      }
    } catch {
      if (isFirebaseConfigured) { setMemberId(null); return null; }
      // Fallback local member ID
      const fallback = `${(currentUser.displayName || 'creator').toLowerCase().replace(/[^a-z0-9]/g, '_')}_${currentUser.uid.slice(-6)}`;
      setMemberId(fallback);
      return fallback;
    }
  }, []);

  useEffect(() => {
    if (isFirebaseConfigured && auth) {
      const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
        if (currentUser) {
          setUser(currentUser);
          await fetchMemberId(currentUser);
        } else {
          setUser(null);
          setMemberId(null);
        }
        setLoading(false);
      });
      return () => unsubscribe();
    } else {
      // Offline/Local demo mode: load cached or initialize guest creator
      try {
        const stored = localStorage.getItem(DEMO_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          setUser(parsed);
          setMemberId(parsed.memberId || 'creator_000001');
        }
      } catch {}
      setLoading(false);
    }
  }, [fetchMemberId]);

  const login = async (email, password) => {
    if (isFirebaseConfigured && auth) {
      const res = await signInWithEmailAndPassword(auth, email, password);
      if (db) {
        try {
          const userDoc = await getDoc(doc(db, 'users', res.user.uid));
          if (!userDoc.exists()) {
            const cleanName = res.user.displayName || email.split('@')[0] || 'Member';
            await setDoc(doc(db, 'users', res.user.uid), {
              email: res.user.email || email,
              displayName: cleanName,
              createdAt: serverTimestamp()
            }, { merge: true });
            await setDoc(doc(db, 'profiles', res.user.uid), {
              displayName: cleanName,
              updatedAt: serverTimestamp()
            }, { merge: true });
          }
        } catch (docErr) {
          console.warn('User document check/upsert warning:', docErr);
        }
      }
      setUser(res.user);
      await fetchMemberId(res.user);
      return res.user;
    } else {
      // Demo direct login
      const name = email.split('@')[0] || 'Creator';
      const demoUser = {
        uid: 'demo_' + Math.random().toString(36).slice(2, 10),
        displayName: name,
        email,
        memberId: `${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${String(Math.floor(100000 + Math.random() * 900000))}`
      };
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoUser));
      setUser(demoUser);
      setMemberId(demoUser.memberId);
      return demoUser;
    }
  };

  const signup = async (email, password, displayName) => {
    const cleanName = displayName?.trim() || email.split('@')[0] || 'Creator';
    if (isFirebaseConfigured && auth) {
      const res = await createUserWithEmailAndPassword(auth, email, password);
      try {
        await updateProfile(res.user, { displayName: cleanName });
        if (db) {
          await setDoc(doc(db, 'users', res.user.uid), {
            email: res.user.email || '',
            displayName: cleanName,
            createdAt: serverTimestamp()
          }, { merge: true });
          await setDoc(doc(db, 'profiles', res.user.uid), {
            displayName: cleanName,
            updatedAt: serverTimestamp()
          }, { merge: true });
        }
      } catch (err) {
        console.warn('Non-fatal profile setup issue:', err);
      }
      setUser(res.user);
      await fetchMemberId(res.user);
      return res.user;
    } else {
      const demoUser = {
        uid: 'demo_' + Math.random().toString(36).slice(2, 10),
        displayName: cleanName,
        email,
        memberId: `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${String(Math.floor(100000 + Math.random() * 900000))}`
      };
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoUser));
      setUser(demoUser);
      setMemberId(demoUser.memberId);
      return demoUser;
    }
  };

  const loginDirect = async (name = 'Creator', email = '') => {
    if (isFirebaseConfigured) throw new Error('For cloud access, sign in with email or Google.');
    const cleanName = (name || '').trim() || 'Creator';
    const cleanEmail = (email || '').trim() || `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '')}@rotsac.local`;
    const memId = `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${String(Math.floor(100000 + Math.random() * 900000))}`;
    const directUser = {
      uid: 'direct_' + Math.random().toString(36).slice(2, 10),
      displayName: cleanName,
      email: cleanEmail,
      memberId: memId,
      isDirect: true
    };
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(directUser));
    setUser(directUser);
    setMemberId(memId);
    return directUser;
  };

  const loginGoogle = async (isSignup = false) => {
    if (isFirebaseConfigured && auth) {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const res = await signInWithPopup(auth, provider);
      const ref = doc(db, 'users', res.user.uid);
      const existing = await getDoc(ref);

      if (!isSignup && !existing.exists()) {
        await signOut(auth);
        throw new Error('No RotSac account found with this Google account. Sign up first.');
      }

      if (isSignup && !existing.exists()) {
        await setDoc(ref, {
          email: res.user.email || '',
          displayName: res.user.displayName || 'RotSac Member',
          createdAt: serverTimestamp()
        });
      }

      setUser(res.user);
      await fetchMemberId(res.user);
      return res.user;
    } else {
      // Demo Google login
      const demoUser = {
        uid: 'google_demo_' + Math.random().toString(36).slice(2, 10),
        displayName: 'Google Member',
        email: 'member@google.local',
        memberId: `member_${String(Math.floor(100000 + Math.random() * 900000))}`
      };
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoUser));
      setUser(demoUser);
      setMemberId(demoUser.memberId);
      return demoUser;
    }
  };

  const updateUserProfile = async ({ displayName, photoURL, phoneNumber, email, bio, role }) => {
    const updated = {
      ...(user || {}),
      displayName: displayName !== undefined ? displayName : user?.displayName,
      photoURL: photoURL !== undefined ? photoURL : user?.photoURL,
      phoneNumber: phoneNumber !== undefined ? phoneNumber : user?.phoneNumber,
      email: email !== undefined ? email : user?.email,
      bio: bio !== undefined ? bio : user?.bio,
      role: role !== undefined ? role : user?.role
    };

    if (isFirebaseConfigured && auth?.currentUser) {
      try {
        await updateProfile(auth.currentUser, {
          displayName: updated.displayName,
          photoURL: updated.photoURL
        });
        if (db) {
          const userRef = doc(db, 'users', auth.currentUser.uid);
          await setDoc(userRef, {
            displayName: updated.displayName,
            photoURL: updated.photoURL,
            phoneNumber: updated.phoneNumber || '',
            bio: updated.bio || '',
            role: updated.role || '',
            updatedAt: serverTimestamp()
          }, { merge: true });
        }
      } catch (err) {
        console.warn('Could not sync profile to Firebase:', err);
      }
    }

    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(updated));
      if (user?.uid) {
        localStorage.setItem(`rotsac-profile-${user.uid}`, JSON.stringify(updated));
      }
    } catch {}

    setUser(updated);
    return updated;
  };

  const logout = async () => {
    if (isFirebaseConfigured && auth) {
      await signOut(auth);
    } else {
      localStorage.removeItem(DEMO_STORAGE_KEY);
    }
    setUser(null);
    setMemberId(null);
  };

  const resetPassword = async (email) => {
    if (isFirebaseConfigured && auth) {
      await sendPasswordResetEmail(auth, email.trim());
    } else {
      await new Promise(r => setTimeout(r, 400));
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        memberId,
        loading,
        isConfigured: isFirebaseConfigured,
        login,
        signup,
        loginDirect,
        loginGoogle,
        logout,
        resetPassword,
        updateUserProfile,
        refreshMemberId: () => fetchMemberId(user)
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
