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
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  serverTimestamp
} from '../services/firebase';
import { apiFetch } from '../services/api';

const AuthContext = createContext(null);

const DEMO_STORAGE_KEY = 'rotsac-dev-user';

async function canUseAccount(account) {
  const {signInProvider, claims} = await account.getIdTokenResult();
  if (signInProvider === 'google.com') {
    return claims.email_verified === true && (await getDocFromServer(doc(db, 'users', account.uid))).exists();
  }
  if (signInProvider !== 'password') return false;
  const access = await getDocFromServer(doc(db, 'emailAccess', account.uid));
  return Boolean(account.email && access.data()?.email === account.email);
}

async function initializeProfile(account) {
  const userRef = doc(db, 'users', account.uid);
  if ((await getDoc(userRef)).exists()) return;
  const displayName = account.displayName || account.email?.split('@')[0] || 'Member';
  await setDoc(userRef, {email: account.email, displayName, createdAt: serverTimestamp()});
  await setDoc(doc(db, 'profiles', account.uid), {displayName, updatedAt: serverTimestamp()}, {merge: true});
}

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
      if (auth?.currentUser === currentUser && data?.memberId) {
        setMemberId(data.memberId);
        return data.memberId;
      }
    } catch {
      if (auth?.currentUser === currentUser) setMemberId(null);
      return null;
    }
  }, []);

  useEffect(() => {
    if (isFirebaseConfigured && auth) {
      const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
        let authorized = false;
        try {
          authorized = currentUser ? await canUseAccount(currentUser) : false;
        } catch {
          // A failed access check must not unlock the workspace.
        }
        if (auth.currentUser !== currentUser) return;
        setUser(authorized ? currentUser : null);
        if (authorized) await fetchMemberId(currentUser);
        else setMemberId(null);
        setLoading(false);
      });
      return () => unsubscribe();
    } else {
      setLoading(false);
    }
  }, [fetchMemberId]);

  const login = async (email, password) => {
    if (isFirebaseConfigured && auth) {
      const res = await signInWithEmailAndPassword(auth, email, password);
      if (!await canUseAccount(res.user)) return {verificationRequired: true};
      await initializeProfile(res.user);
      setUser(res.user);
      await fetchMemberId(res.user);
      return res.user;
    } else {
      throw new Error('Configure Firebase authentication to sign in.');
    }
  };

  const signup = async (email, password, displayName) => {
    const cleanName = displayName?.trim() || email.split('@')[0] || 'Creator';
    if (isFirebaseConfigured && auth) {
      const res = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(res.user, {displayName: cleanName});
      return {verificationRequired: true};
    } else {
      throw new Error('Configure Firebase authentication to sign in.');
    }
  };

  const sendEmailCode = () => apiFetch('/api/email-verification/send', {method: 'POST', body: {}});

  const verifyEmailCode = async code => {
    const account = auth?.currentUser;
    if (!account) throw new Error('Sign in again to verify your email.');
    await apiFetch('/api/email-verification/verify', {method: 'POST', body: {code}});
    if (auth.currentUser !== account || !await canUseAccount(account)) throw new Error('Sign in again to finish verification.');
    await initializeProfile(account);
    setUser(account);
    await fetchMemberId(account);
  };

  const loginGoogle = async (isSignup = false) => {
    if (isFirebaseConfigured && auth) {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const res = await signInWithPopup(auth, provider);
      const ref = doc(db, 'users', res.user.uid);
      const existing = await getDocFromServer(ref);

      if (!isSignup && !existing.exists()) {
        await signOut(auth);
        throw Object.assign(new Error('Create a RotSac account to continue with Google.'), {code: 'registration-required'});
      }

      if (isSignup && !existing.exists()) {
        await apiFetch('/api/google-registration', {method: 'POST', body: {}});
      }

      if (auth.currentUser !== res.user || !await canUseAccount(res.user)) throw new Error('Google registration could not be confirmed.');
      setUser(res.user);
      await fetchMemberId(res.user);
      return res.user;
    } else {
      throw new Error('Configure Firebase authentication to sign in.');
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

    setUser(updated);
    return updated;
  };

  const logout = async () => {
    if (isFirebaseConfigured && auth) {
      await signOut(auth);
    }
    if (user?.uid) localStorage.removeItem(`rotsac-profile-${user.uid}`);
    localStorage.removeItem('rotsac-auth-token');
    localStorage.removeItem(DEMO_STORAGE_KEY);
    sessionStorage.removeItem('rotsac-gh-token');
    setUser(null);
    setMemberId(null);
  };

  const resetPassword = async (email) => {
    if (isFirebaseConfigured && auth) {
      await sendPasswordResetEmail(auth, email.trim());
    } else {
      throw new Error('Configure Firebase authentication to reset your password.');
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
        sendEmailCode,
        verifyEmailCode,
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
