// Autentikasi Firebase Auth (Google Sign-In + Email/Password + Verifikasi Email + Reset Password)
// Tetap mempertahankan interface window.FHRYDL_AUTH agar UI & routing berjalan mulus.
(function () {
  const cfg = window.FHRYDL_CONFIG || {};
  const fbCfg = cfg.FIREBASE || {};
  let fbAuth = null;
  let cachedUser = null;
  let cachedToken = '';
  let lastAuthEvent = null;
  let pendingResetCode = '';
  let pendingUnverifiedUser = null;
  let authReadyPromise = null;

  function isFirebaseConfigured() {
    return Boolean(fbCfg && fbCfg.apiKey && fbCfg.authDomain && fbCfg.projectId);
  }

  function normalizeUser(fbUser) {
    if (!fbUser) return null;
    return {
      id: fbUser.uid,
      uid: fbUser.uid,
      email: fbUser.email || '',
      emailVerified: Boolean(fbUser.emailVerified),
      displayName: fbUser.displayName || '',
      photoURL: fbUser.photoURL || '',
      user_metadata: {
        full_name: fbUser.displayName || '',
        name: fbUser.displayName || '',
        avatar_url: fbUser.photoURL || ''
      },
      _raw: fbUser
    };
  }

  function getRedirectBaseUrl() {
    try {
      return window.location.origin + '/';
    } catch (e) {
      return cfg.DOMAIN || '/';
    }
  }

  function setAuthCookie(idToken, expiresIn = 3500) {
    if (!idToken) return;
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `fb-id-token=${encodeURIComponent(idToken)}; Path=/; Max-Age=${expiresIn}; SameSite=Lax${secure}`;
    document.cookie = `sb-access-token=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  }

  function clearAuthCookie() {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `fb-id-token=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    document.cookie = `sb-access-token=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  }

  function hasLocalSession() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (k.startsWith('firebase:authUser:')) return true;
      }
    } catch (e) {}
    return Boolean(document.cookie && document.cookie.includes('fb-id-token='));
  }

  function isPasswordOnlyUnverified(fbUser) {
    if (!fbUser || fbUser.emailVerified) return false;
    const providers = Array.isArray(fbUser.providerData) ? fbUser.providerData : [];
    const usesGoogle = providers.some(p => p && p.providerId === 'google.com');
    return !usesGoogle;
  }

  function inspectAuthCallback() {
    const hashRaw = (window.location.hash || '').replace(/^#/, '');
    const searchRaw = (window.location.search || '').replace(/^\?/, '');

    const hashParams = new URLSearchParams(
      hashRaw.includes('=') && !hashRaw.includes('?') ? hashRaw : (hashRaw.split('?')[1] || '')
    );
    const searchParams = new URLSearchParams(searchRaw);
    const pick = (key) => searchParams.get(key) || hashParams.get(key) || '';

    const mode = (pick('mode') || '').toLowerCase();
    const oobCode = pick('oobCode');
    const error = pick('error');
    const errorCode = pick('error_code');
    const errorDescription = pick('error_description');
    const flow = (pick('flow') || '').toLowerCase();

    let type = '';
    if (mode === 'verifyemail') type = 'signup';
    else if (mode === 'resetpassword') type = 'recovery';
    else if (mode === 'recoveremail') type = 'email_change';

    const isCallback = Boolean(
      error || errorCode || errorDescription ||
      (mode && oobCode) ||
      (flow === 'recovery' && oobCode)
    );

    return {
      isCallback,
      mode,
      oobCode,
      error,
      errorCode,
      errorDescription: errorDescription ? decodeURIComponent(errorDescription.replace(/\+/g, ' ')) : '',
      type,
      flow
    };
  }

  function clearAuthUrlParams(targetHash) {
    try {
      const next = targetHash || '#login';
      const cleanUrl = window.location.pathname + next;
      window.history.replaceState(null, '', cleanUrl);
    } catch (e) {}
  }

  function translateAuthError(err) {
    const code = String(err?.code || '').toLowerCase();
    const raw = (err && (err.message || err.error_description || String(err))) || '';
    const msg = raw.toLowerCase();

    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Email atau password salah. Periksa kembali lalu coba lagi.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'Email ini sudah terdaftar. Silakan login atau gunakan fitur Lupa Sandi.';
    }
    if (code === 'auth/invalid-email') {
      return 'Format email tidak valid. Pastikan penulisannya benar.';
    }
    if (code === 'auth/weak-password') {
      return 'Password minimal harus 6 karakter.';
    }
    if (code === 'auth/too-many-requests') {
      return 'Terlalu banyak percobaan. Tunggu beberapa saat sebelum mencoba lagi.';
    }
    if (code === 'auth/user-disabled') {
      return 'Akun ini sedang dinonaktifkan. Hubungi admin FHRYDL MARKET.';
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'Login Google dibatalkan. Silakan coba lagi.';
    }
    if (code === 'auth/popup-blocked') {
      return 'Popup login Google diblokir browser. Izinkan popup lalu coba lagi.';
    }
    if (code === 'auth/unauthorized-domain') {
      return 'Domain ini belum ditambahkan di Firebase Console > Authentication > Settings > Authorized domains.';
    }
    if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
      return 'Link verifikasi atau reset sudah kedaluwarsa atau tidak valid. Silakan minta link baru.';
    }
    if (code === 'auth/network-request-failed') {
      return 'Koneksi jaringan bermasalah. Periksa internet kamu lalu coba lagi.';
    }
    if (code === 'auth/operation-not-allowed') {
      return 'Metode login ini belum diaktifkan di Firebase Console > Authentication > Sign-in method.';
    }
    if (msg.includes('email not confirmed')) {
      return 'Email belum diverifikasi. Cek kotak masuk atau folder spam email kamu.';
    }
    if (msg.includes('api-key-not-valid') || msg.includes('invalid-api-key')) {
      return 'API Key Firebase belum diisi atau tidak valid. Periksa js/config.js.';
    }
    if (!raw) return 'Terjadi kesalahan autentikasi. Silakan coba lagi.';
    return raw;
  }

  function initFirebase() {
    if (!isFirebaseConfigured() || !window.firebase || !window.firebase.initializeApp) {
      return null;
    }
    try {
      if (!window.firebase.apps || !window.firebase.apps.length) {
        window.firebase.initializeApp(fbCfg);
      }
      const auth = window.firebase.auth();
      auth.languageCode = 'id';

      authReadyPromise = new Promise((resolve) => {
        let settled = false;
        auth.onIdTokenChanged(async (fbUser) => {
          if (fbUser && isPasswordOnlyUnverified(fbUser)) {
            pendingUnverifiedUser = fbUser;
            cachedUser = null;
            cachedToken = '';
            clearAuthCookie();
            if (!settled) { settled = true; resolve(null); }
            return;
          }
          if (fbUser) {
            try {
              const token = await fbUser.getIdToken(false);
              cachedToken = token;
              setAuthCookie(token, 3500);
            } catch (e) {}
            const isFirst = !cachedUser;
            cachedUser = normalizeUser(fbUser);
            lastAuthEvent = settled ? (isFirst ? 'SIGNED_IN' : 'TOKEN_REFRESHED') : 'INITIAL_SESSION';
            window.dispatchEvent(new CustomEvent('fhrydl:auth-event', {
              detail: {
                event: lastAuthEvent,
                session: { access_token: cachedToken, user: cachedUser }
              }
            }));
            if (!settled) { settled = true; resolve(fbUser); }
          } else {
            const wasLoggedIn = Boolean(cachedUser);
            cachedUser = null;
            cachedToken = '';
            clearAuthCookie();
            if (wasLoggedIn) {
              lastAuthEvent = 'SIGNED_OUT';
              window.dispatchEvent(new CustomEvent('fhrydl:auth-event', {
                detail: { event: 'SIGNED_OUT', session: null }
              }));
            }
            if (!settled) { settled = true; resolve(null); }
          }
        });
      });

      return auth;
    } catch (e) {
      console.error('Firebase init error:', e);
      return null;
    }
  }

  fbAuth = initFirebase();

  async function waitForAuthReady() {
    if (!fbAuth) return null;
    if (authReadyPromise) {
      await authReadyPromise;
    }
    return fbAuth.currentUser || null;
  }

  async function syncCookieFromSession(forceRefresh = false) {
    if (!fbAuth) return null;
    try {
      const fbUser = await waitForAuthReady();
      if (!fbUser || isPasswordOnlyUnverified(fbUser)) {
        clearAuthCookie();
        return null;
      }
      const token = await fbUser.getIdToken(forceRefresh);
      cachedToken = token;
      setAuthCookie(token, 3500);
      cachedUser = normalizeUser(fbUser);
      return { access_token: token, user: cachedUser };
    } catch (e) {
      return null;
    }
  }

  function ensureAuth() {
    if (!fbAuth) {
      throw new Error('Konfigurasi Firebase belum diisi di js/config.js. Masukkan data project Firebase kamu terlebih dahulu.');
    }
    return fbAuth;
  }

  function goLogin(reason) {
    const params = reason ? { auth: reason } : null;
    if (typeof window.navigateTo === 'function') {
      window.navigateTo('login', params);
    } else {
      window.location.replace(reason ? `index.html#login?auth=${reason}` : 'index.html#login');
    }
  }

  window.FHRYDL_AUTH = {
    sb: null,
    provider: 'firebase',
    hasLocalSession,
    setAuthCookie,
    clearAuthCookie,
    inspectAuthCallback,
    clearAuthUrlParams,
    translateAuthError,
    getRedirectBaseUrl,
    getLastAuthEvent: () => lastAuthEvent,

    async getIdToken(forceRefresh = false) {
      const session = await syncCookieFromSession(forceRefresh);
      return session ? session.access_token : '';
    },

    async getSession() {
      return syncCookieFromSession(false);
    },

    async getCurrentUser() {
      if (cachedUser) return cachedUser;
      const session = await syncCookieFromSession(false);
      return session ? session.user : null;
    },

    async signInWithEmail(email, password) {
      const auth = ensureAuth();
      const cred = await auth.signInWithEmailAndPassword(email, password);
      const fbUser = cred.user;
      if (fbUser && isPasswordOnlyUnverified(fbUser)) {
        pendingUnverifiedUser = fbUser;
        await auth.signOut().catch(() => {});
        throw new Error('Email not confirmed');
      }
      const token = await fbUser.getIdToken(true);
      cachedToken = token;
      setAuthCookie(token, 3500);
      cachedUser = normalizeUser(fbUser);
      lastAuthEvent = 'SIGNED_IN';
      window.dispatchEvent(new CustomEvent('fhrydl:auth-event', {
        detail: { event: 'SIGNED_IN', session: { access_token: token, user: cachedUser } }
      }));
      return { session: { access_token: token, user: cachedUser }, user: cachedUser };
    },

    async signInWithGoogle() {
      const auth = ensureAuth();
      const googleClientId = String(cfg.GOOGLE_CLIENT_ID || '').trim();

      // Mode utama: Google Identity Services langsung tanpa redirect ke firebaseapp.com (tanpa layar putih & garis ungu)
      if (googleClientId && window.google && window.google.accounts && window.google.accounts.oauth2) {
        return new Promise((resolve, reject) => {
          try {
            const client = window.google.accounts.oauth2.initTokenClient({
              client_id: googleClientId,
              scope: 'openid email profile',
              prompt: 'select_account',
              error_callback: (err) => {
                if (err && err.type === 'popup_closed') {
                  reject(new Error('Login Google dibatalkan. Silakan coba lagi.'));
                } else {
                  reject(new Error('Popup login Google diblokir atau gagal dibuka.'));
                }
              },
              callback: async (resp) => {
                if (!resp || resp.error || !resp.access_token) {
                  reject(new Error(resp?.error_description || resp?.error || 'Login Google dibatalkan.'));
                  return;
                }
                try {
                  const credential = window.firebase.auth.GoogleAuthProvider.credential(null, resp.access_token);
                  const cred = await auth.signInWithCredential(credential);
                  const fbUser = cred.user;
                  const token = await fbUser.getIdToken(true);
                  cachedToken = token;
                  setAuthCookie(token, 3500);
                  cachedUser = normalizeUser(fbUser);
                  lastAuthEvent = 'SIGNED_IN';
                  window.dispatchEvent(new CustomEvent('fhrydl:auth-event', {
                    detail: { event: 'SIGNED_IN', session: { access_token: token, user: cachedUser } }
                  }));
                  if (typeof window.navigateTo === 'function') {
                    window.navigateTo('dashboard');
                  }
                  resolve({ session: { access_token: token, user: cachedUser }, user: cachedUser });
                } catch (e) {
                  reject(e);
                }
              }
            });
            client.requestAccessToken();
          } catch (err) {
            reject(err);
          }
        });
      }

      // Fallback otomatis jika GOOGLE_CLIENT_ID belum diisi di js/config.js
      const provider = new window.firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        const cred = await auth.signInWithPopup(provider);
        const fbUser = cred.user;
        const token = await fbUser.getIdToken(true);
        cachedToken = token;
        setAuthCookie(token, 3500);
        cachedUser = normalizeUser(fbUser);
        lastAuthEvent = 'SIGNED_IN';
        window.dispatchEvent(new CustomEvent('fhrydl:auth-event', {
          detail: { event: 'SIGNED_IN', session: { access_token: token, user: cachedUser } }
        }));
        if (typeof window.navigateTo === 'function') {
          window.navigateTo('dashboard');
        }
        return { session: { access_token: token, user: cachedUser }, user: cachedUser };
      } catch (err) {
        if (err && err.code === 'auth/popup-blocked') {
          await auth.signInWithRedirect(provider);
          return null;
        }
        throw err;
      }
    },

    async signUpWithEmail(name, email, password) {
      const auth = ensureAuth();
      const cred = await auth.createUserWithEmailAndPassword(email, password);
      const fbUser = cred.user;
      if (fbUser && name) {
        await fbUser.updateProfile({ displayName: name }).catch(() => {});
      }
      await fbUser.sendEmailVerification({
        url: getRedirectBaseUrl() + '#login?auth=verified',
        handleCodeInApp: false
      });
      pendingUnverifiedUser = fbUser;
      await auth.signOut().catch(() => {});
      cachedUser = null;
      cachedToken = '';
      clearAuthCookie();
      return { session: null, user: normalizeUser(fbUser) };
    },

    async resendConfirmation(email) {
      ensureAuth();
      if (pendingUnverifiedUser && (!email || (pendingUnverifiedUser.email || '').toLowerCase() === String(email).toLowerCase())) {
        await pendingUnverifiedUser.sendEmailVerification({
          url: getRedirectBaseUrl() + '#login?auth=verified',
          handleCodeInApp: false
        });
        return { ok: true };
      }
      throw new Error('Silakan coba login ulang dengan email & password kamu agar link verifikasi baru bisa dikirim.');
    },

    async sendPasswordReset(email) {
      const auth = ensureAuth();
      await auth.sendPasswordResetEmail(email, {
        url: getRedirectBaseUrl() + '?flow=recovery',
        handleCodeInApp: false
      });
      return { ok: true };
    },

    async updatePassword(newPassword) {
      const auth = ensureAuth();
      if (pendingResetCode) {
        await auth.confirmPasswordReset(pendingResetCode, newPassword);
        pendingResetCode = '';
        return { ok: true };
      }
      const fbUser = auth.currentUser;
      if (!fbUser) {
        throw new Error('Sesi pemulihan password sudah habis. Silakan minta link reset baru.');
      }
      await fbUser.updatePassword(newPassword);
      return { user: normalizeUser(fbUser) };
    },

    async exchangeCallbackSession(cbInfo) {
      const auth = ensureAuth();
      const info = cbInfo || inspectAuthCallback();

      if (info.error || info.errorDescription) {
        throw new Error(info.errorDescription || info.error || 'Link tidak valid atau sudah kedaluwarsa.');
      }

      if (info.mode === 'verifyemail' && info.oobCode) {
        await auth.applyActionCode(info.oobCode);
        return null;
      }

      if (info.mode === 'resetpassword' && info.oobCode) {
        const email = await auth.verifyPasswordResetCode(info.oobCode);
        pendingResetCode = info.oobCode;
        return { access_token: '', user: { email: email || '' }, isResetCode: true };
      }

      const session = await syncCookieFromSession(false);
      return session || null;
    },

    async requireAuth(silentRedirect = false) {
      if (!fbAuth) {
        clearAuthCookie();
        if (!silentRedirect) goLogin('required');
        return null;
      }
      try {
        const session = await syncCookieFromSession(false);
        if (!session || !session.user) {
          cachedUser = null;
          if (!silentRedirect) goLogin('required');
          return null;
        }
        document.documentElement.style.visibility = 'visible';
        return session.user;
      } catch (e) {
        if (!silentRedirect) goLogin('required');
        return null;
      }
    },

    async redirectIfLoggedIn() {
      const session = await syncCookieFromSession(false);
      if (session && session.user) {
        if (typeof window.navigateTo === 'function') {
          window.navigateTo('dashboard');
        } else {
          window.location.replace('index.html#dashboard');
        }
      }
    },

    async logout() {
      cachedUser = null;
      cachedToken = '';
      pendingUnverifiedUser = null;
      pendingResetCode = '';
      clearAuthCookie();
      if (fbAuth) {
        try { await fbAuth.signOut(); } catch (e) {}
      }
      goLogin();
    }
  };
})();
