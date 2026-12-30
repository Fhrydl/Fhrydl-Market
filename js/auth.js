// Autentikasi Ketat Supabase (Google OAuth + Email/Password + Callback Verifikasi & Reset)
(function () {
  const cfg = window.FHRYDL_CONFIG || {};
  let sbClient = null;
  let cachedUser = null;
  let lastAuthEvent = null;

  function getSupabaseStorageKey() {
    try {
      const ref = new URL(cfg.SUPABASE_URL).hostname.split('.')[0];
      return `sb-${ref}-auth-token`;
    } catch (e) {
      return null;
    }
  }

  function hasLocalSession() {
    const key = getSupabaseStorageKey();
    if (!key) return false;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && (parsed.access_token || parsed.refresh_token));
    } catch (e) {
      return false;
    }
  }

  function getRedirectBaseUrl() {
    try {
      return window.location.origin + '/';
    } catch (e) {
      return cfg.DOMAIN || '/';
    }
  }

  function setAuthCookie(accessToken, expiresIn = 3600) {
    if (!accessToken) return;
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `sb-access-token=${encodeURIComponent(accessToken)}; Path=/; Max-Age=${expiresIn}; SameSite=Lax${secure}`;
  }

  function clearAuthCookie() {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `sb-access-token=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  }

  function inspectAuthCallback() {
    const hashRaw = (window.location.hash || '').replace(/^#/, '');
    const searchRaw = (window.location.search || '').replace(/^\?/, '');

    const hashParams = new URLSearchParams(hashRaw.includes('=') && !hashRaw.includes('?') ? hashRaw : (hashRaw.split('?')[1] || ''));
    const searchParams = new URLSearchParams(searchRaw);

    const pick = (key) => hashParams.get(key) || searchParams.get(key) || '';

    const error = pick('error');
    const errorCode = pick('error_code');
    const errorDescription = pick('error_description');
    const accessToken = pick('access_token');
    const refreshToken = pick('refresh_token');
    const code = pick('code');
    const type = (pick('type') || '').toLowerCase();
    const flow = (pick('flow') || '').toLowerCase();
    const tokenHash = pick('token_hash');

    const isCallback = Boolean(
      error || errorCode || errorDescription ||
      accessToken || refreshToken || code || tokenHash ||
      flow === 'recovery' ||
      ['signup', 'email', 'recovery', 'magiclink', 'email_change', 'invite'].includes(type)
    );

    return {
      isCallback,
      error,
      errorCode,
      errorDescription: errorDescription ? decodeURIComponent(errorDescription.replace(/\+/g, ' ')) : '',
      accessToken,
      refreshToken,
      code,
      type,
      flow,
      tokenHash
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
    const raw = (err && (err.message || err.error_description || String(err))) || '';
    const msg = raw.toLowerCase();

    if (!raw) return 'Terjadi kesalahan autentikasi. Silakan coba lagi.';
    if (msg.includes('invalid login credentials')) return 'Email atau password salah. Periksa kembali lalu coba lagi.';
    if (msg.includes('email not confirmed')) return 'Email belum diverifikasi. Cek kotak masuk atau folder spam email kamu.';
    if (msg.includes('user already registered') || msg.includes('already been registered')) return 'Email ini sudah terdaftar. Silakan login atau gunakan fitur Lupa Sandi.';
    if (msg.includes('password should be at least')) return 'Password minimal harus 6 karakter.';
    if (msg.includes('unable to validate email') || msg.includes('invalid email')) return 'Format email tidak valid. Pastikan penulisannya benar.';
    if (msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('over_email_send_rate_limit')) return 'Terlalu banyak percobaan. Tunggu beberapa saat sebelum mencoba lagi.';
    if (msg.includes('expired') || msg.includes('otp_expired')) return 'Link verifikasi atau reset sudah kedaluwarsa. Silakan minta link baru.';
    if (msg.includes('access_denied')) return 'Akses login dibatalkan. Silakan coba lagi jika ingin masuk.';
    if (msg.includes('provider is not enabled')) return 'Login dengan Google belum diaktifkan di server Supabase.';
    if (msg.includes('same password') || msg.includes('different from the old')) return 'Password baru tidak boleh sama dengan password sebelumnya.';
    if (msg.includes('network') || msg.includes('failed to fetch')) return 'Koneksi jaringan bermasalah. Periksa internet kamu lalu coba lagi.';
    if (msg.includes('weak password')) return 'Password terlalu lemah. Gunakan kombinasi huruf besar, huruf kecil, dan angka.';

    return raw;
  }

  if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient) {
    try {
      sbClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce'
        }
      });

      sbClient.auth.onAuthStateChange((event, session) => {
        lastAuthEvent = event;
        if (session && session.access_token) {
          setAuthCookie(session.access_token, session.expires_in || 3600);
          if (session.user) cachedUser = session.user;
        } else if (event === 'SIGNED_OUT') {
          cachedUser = null;
          clearAuthCookie();
        }
        window.dispatchEvent(new CustomEvent('fhrydl:auth-event', {
          detail: { event, session }
        }));
      });
    } catch (e) {
      sbClient = null;
    }
  }

  async function syncCookieFromSession() {
    if (!sbClient) return null;
    try {
      const { data } = await sbClient.auth.getSession();
      if (data && data.session && data.session.access_token) {
        setAuthCookie(data.session.access_token, data.session.expires_in || 3600);
        if (data.session.user) cachedUser = data.session.user;
        return data.session;
      }
    } catch (e) {
      return null;
    }
    clearAuthCookie();
    return null;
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
    sb: sbClient,
    hasLocalSession,
    setAuthCookie,
    clearAuthCookie,
    inspectAuthCallback,
    clearAuthUrlParams,
    translateAuthError,
    getRedirectBaseUrl,
    getLastAuthEvent: () => lastAuthEvent,

    async getSession() {
      return syncCookieFromSession();
    },

    async getCurrentUser() {
      if (cachedUser) return cachedUser;
      const session = await syncCookieFromSession();
      return session ? (session.user || null) : null;
    },

    async signInWithEmail(email, password) {
      if (!sbClient) throw new Error('Server autentikasi belum aktif. Hubungi admin FHRYDL MARKET.');
      const { data, error } = await sbClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (data.session && data.session.access_token) {
        setAuthCookie(data.session.access_token, data.session.expires_in || 3600);
        cachedUser = data.session.user || null;
      }
      return data;
    },

    async signInWithGoogle() {
      if (!sbClient) throw new Error('Server autentikasi belum aktif. Hubungi admin FHRYDL MARKET.');
      const { data, error } = await sbClient.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: getRedirectBaseUrl(),
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account'
          }
        }
      });
      if (error) throw error;
      return data;
    },

    async signUpWithEmail(name, email, password) {
      if (!sbClient) throw new Error('Server autentikasi belum aktif. Hubungi admin FHRYDL MARKET.');
      const { data, error } = await sbClient.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: getRedirectBaseUrl(),
          data: {
            full_name: name,
            name: name
          }
        }
      });
      if (error) throw error;
      if (data.session && data.session.access_token) {
        setAuthCookie(data.session.access_token, data.session.expires_in || 3600);
        cachedUser = data.session.user || null;
      }
      return data;
    },

    async resendConfirmation(email) {
      if (!sbClient) throw new Error('Server autentikasi belum aktif. Hubungi admin FHRYDL MARKET.');
      const { data, error } = await sbClient.auth.resend({
        type: 'signup',
        email,
        options: {
          emailRedirectTo: getRedirectBaseUrl()
        }
      });
      if (error) throw error;
      return data;
    },

    // FIX: Sertakan ?flow=recovery agar PKCE callback tetap dikenali sebagai reset password
    async sendPasswordReset(email) {
      if (!sbClient) throw new Error('Server autentikasi belum aktif. Hubungi admin FHRYDL MARKET.');
      const { data, error } = await sbClient.auth.resetPasswordForEmail(email, {
        redirectTo: getRedirectBaseUrl() + '?flow=recovery'
      });
      if (error) throw error;
      return data;
    },

    async updatePassword(newPassword) {
      if (!sbClient) throw new Error('Server autentikasi belum aktif. Hubungi admin FHRYDL MARKET.');
      const { data, error } = await sbClient.auth.updateUser({
        password: newPassword
      });
      if (error) throw error;
      if (data && data.user) cachedUser = data.user;
      return data;
    },

    async exchangeCallbackSession(cbInfo) {
      if (!sbClient) throw new Error('Server autentikasi belum aktif. Hubungi admin FHRYDL MARKET.');
      const info = cbInfo || inspectAuthCallback();

      if (info.error || info.errorDescription) {
        throw new Error(info.errorDescription || info.error || 'Link tidak valid atau sudah kedaluwarsa.');
      }

      if (info.code) {
        const existing = await syncCookieFromSession();
        if (existing) return existing;
        const { data, error } = await sbClient.auth.exchangeCodeForSession(info.code);
        if (error) {
          const retrySession = await syncCookieFromSession();
          if (retrySession) return retrySession;
          throw error;
        }
        if (data && data.session) {
          setAuthCookie(data.session.access_token, data.session.expires_in || 3600);
          cachedUser = data.session.user || null;
          return data.session;
        }
      }

      if (info.tokenHash && info.type) {
        const { data, error } = await sbClient.auth.verifyOtp({
          token_hash: info.tokenHash,
          type: info.type
        });
        if (error) throw error;
        if (data && data.session) {
          setAuthCookie(data.session.access_token, data.session.expires_in || 3600);
          cachedUser = data.session.user || null;
          return data.session;
        }
      }

      if (info.accessToken && info.refreshToken) {
        const { data, error } = await sbClient.auth.setSession({
          access_token: info.accessToken,
          refresh_token: info.refreshToken
        });
        if (error) throw error;
        if (data && data.session) {
          setAuthCookie(data.session.access_token, data.session.expires_in || 3600);
          cachedUser = data.session.user || null;
          return data.session;
        }
      }

      for (let i = 0; i < 6; i++) {
        const session = await syncCookieFromSession();
        if (session) return session;
        await new Promise((r) => setTimeout(r, 250));
      }

      return null;
    },

    async requireAuth(silentRedirect = false) {
      if (!sbClient) {
        clearAuthCookie();
        if (!silentRedirect) goLogin('required');
        return null;
      }
      try {
        const session = await syncCookieFromSession();
        if (!session) {
          cachedUser = null;
          if (!silentRedirect) goLogin('required');
          return null;
        }

        const user = session.user || cachedUser;
        if (user) {
          document.documentElement.style.visibility = 'visible';
          sbClient.auth.getUser(session.access_token).then(({ data, error }) => {
            if (error && (error.status === 401 || error.status === 403)) {
              cachedUser = null;
              clearAuthCookie();
              sbClient.auth.signOut().catch(() => {});
              goLogin('expired');
            } else if (data && data.user) {
              cachedUser = data.user;
            }
          }).catch(() => {});
          return user;
        }

        const { data, error } = await sbClient.auth.getUser(session.access_token);
        if (error && (error.status === 401 || error.status === 403)) {
          cachedUser = null;
          clearAuthCookie();
          await sbClient.auth.signOut().catch(() => {});
          if (!silentRedirect) goLogin('expired');
          return null;
        }
        if (data && data.user) cachedUser = data.user;
        document.documentElement.style.visibility = 'visible';
        return cachedUser;
      } catch (e) {
        return cachedUser;
      }
    },

    async redirectIfLoggedIn() {
      const session = await syncCookieFromSession();
      if (session) {
        if (typeof window.navigateTo === 'function') {
          window.navigateTo('dashboard');
        } else {
          window.location.replace('index.html#dashboard');
        }
      }
    },

    async logout() {
      cachedUser = null;
      clearAuthCookie();
      if (sbClient) {
        try { await sbClient.auth.signOut(); } catch (e) {}
      }
      goLogin();
    }
  };
})();
