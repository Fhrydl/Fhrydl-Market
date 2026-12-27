// Autentikasi Ketat Supabase (Tanpa Mode Demo / Tanpa Bypass localStorage)
(function () {
  const cfg = window.FHRYDL_CONFIG || {};
  let sbClient = null;

  if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient) {
    try {
      sbClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true }
      });
    } catch (e) {
      sbClient = null;
    }
  }

  function setAuthCookie(accessToken, expiresIn = 3600) {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `sb-access-token=${encodeURIComponent(accessToken)}; Path=/; Max-Age=${expiresIn}; SameSite=Lax${secure}`;
  }

  function clearAuthCookie() {
    document.cookie = 'sb-access-token=; Path=/; Max-Age=0; SameSite=Lax';
  }

  async function syncCookieFromSession() {
    if (!sbClient) return null;
    try {
      const { data } = await sbClient.auth.getSession();
      if (data && data.session && data.session.access_token) {
        setAuthCookie(data.session.access_token, data.session.expires_in || 3600);
        return data.session;
      }
    } catch (e) {}
    clearAuthCookie();
    return null;
  }

  window.FHRYDL_AUTH = {
    sb: sbClient,
    setAuthCookie,
    clearAuthCookie,
    async requireAuth() {
      // Lapis kedua di client-side (lapis pertama berjalan di Vercel middleware.js)
      if (!sbClient) {
        clearAuthCookie();
        window.location.replace('index.html?auth=required');
        return null;
      }
      try {
        const session = await syncCookieFromSession();
        if (!session) {
          window.location.replace('index.html?auth=required');
          return null;
        }
        const { data, error } = await sbClient.auth.getUser(session.access_token);
        if (error || !data || !data.user) {
          clearAuthCookie();
          await sbClient.auth.signOut().catch(() => {});
          window.location.replace('index.html?auth=expired');
          return null;
        }
        document.documentElement.style.visibility = 'visible';
        return data.user;
      } catch (e) {
        clearAuthCookie();
        window.location.replace('index.html?auth=required');
        return null;
      }
    },
    async redirectIfLoggedIn() {
      const session = await syncCookieFromSession();
      if (session) {
        window.location.replace('dashboard.html');
      }
    },
    async logout() {
      clearAuthCookie();
      if (sbClient) {
        try { await sbClient.auth.signOut(); } catch (e) {}
      }
      window.location.replace('index.html');
    }
  };
})();
