// js/live-feed.js
// Mesin Real-Time FHRYDL MARKET:
// 1. Supabase Realtime (mt5_accounts + market_quotes langsung dari terminal MT5)
// 2. Binance Public WebSocket (Crypto tick real-time sub-detik)
// 3. Polling cepat /api/live-quotes setiap 5 detik (Forex, Metals, Indices, Stocks)
(function () {
  const BINANCE_STREAMS = {
    BTCUSDT: { symbol: 'BTCUSD', digits: 2 },
    ETHUSDT: { symbol: 'ETHUSD', digits: 2 },
    SOLUSDT: { symbol: 'SOLUSD', digits: 2 },
    XRPUSDT: { symbol: 'XRPUSD', digits: 4 },
    BNBUSDT: { symbol: 'BNBUSD', digits: 2 },
    LTCUSDT: { symbol: 'LTCUSD', digits: 2 },
    DOGEUSDT: { symbol: 'DOGEUSD', digits: 4 },
    ADAUSDT: { symbol: 'ADAUSD', digits: 4 },
    DOTUSDT: { symbol: 'DOTUSD', digits: 3 },
    AVAXUSDT: { symbol: 'AVAXUSD', digits: 2 }
  };

  function normalizeSymbol(raw) {
    let s = String(raw ?? '').trim();
    if (!s || s === '-') return '-';
    s = s.replace(/^#+/, '');
    s = s.replace(/(\.[A-Za-z0-9]{1,8}|_[A-Za-z0-9]{1,6}|-[A-Za-z0-9]{1,6}|\+)$/, '');
    if (/^[A-Z]{6}[a-z]$/.test(s) || /^(BTC|ETH|SOL|XRP|BNB|LTC|XAU|XAG|WTI|BRN)[A-Z]{3}[a-z]$/.test(s)) {
      s = s.slice(0, -1);
    }
    s = s.toUpperCase();
    if (/^[A-Z]{6}[MCIRZS]$/.test(s) && /^(EUR|GBP|USD|CHF|AUD|NZD|CAD|JPY|XAU|XAG|BTC|ETH|SOL|XRP|BNB|LTC)(USD|EUR|GBP|JPY|AUD|CAD|CHF|NZD)[MCIRZS]$/.test(s)) {
      s = s.slice(0, 6);
    }
    return s;
  }

  const state = {
    quotes: new Map(),
    account: null,
    accounts: [],
    history: [],
    historyLoaded: false,
    historyLogin: '',
    activeLogin: localStorage.getItem('fhrydl_active_mt5_login') || '',
    isLive: false,
    sources: new Set(),
    ws: null
  };

  let rtChannel = null;
  let rtUserId = null;

  function fmtMoney(v, currency = 'USD') {
    const num = Number(v || 0);
    const prefix = currency === 'USD' ? '$' : `${currency} `;
    return prefix + num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setFeedBadge(mode) {
    state.isLive = mode === 'live';
    document.querySelectorAll('#feedStatusPill').forEach(el => {
      el.classList.remove('demo', 'live', 'err');
      if (mode === 'live') {
        el.classList.add('live');
        el.innerHTML = '<span class="dot"></span>LIVE FEED';
      } else if (mode === 'offline') {
        el.classList.add('err');
        el.innerHTML = '<span class="dot"></span>FEED OFFLINE';
      } else {
        el.classList.add('demo');
        el.innerHTML = '<span class="dot"></span>CONNECTING...';
      }
    });
  }

  function handleQuote(q, emitSingle = true) {
    if (!q || !q.symbol || q.bid == null) return;
    const bid = Number(q.bid);
    if (!Number.isFinite(bid) || bid <= 0) return;

    const normalized = {
      symbol: normalizeSymbol(q.symbol),
      bid,
      ask: q.ask != null && Number(q.ask) > 0 ? Number(q.ask) : bid,
      spread: q.spread != null ? Number(q.spread) : undefined,
      change: q.change != null ? Number(q.change) : undefined,
      digits: q.digits != null ? Number(q.digits) : 5,
      source: q.source || 'live',
      updated_at: q.updated_at || new Date().toISOString()
    };

    state.quotes.set(normalized.symbol, normalized);
    state.sources.add(normalized.source);
    setFeedBadge('live');

    const priceText = normalized.bid.toFixed(normalized.digits);
    document.querySelectorAll(`[data-live-symbol="${normalized.symbol}"]`).forEach(el => {
      el.textContent = priceText;
    });

    if (emitSingle) {
      window.dispatchEvent(new CustomEvent('fhrydl:quote-update', { detail: normalized }));
    }
  }

  async function loadLiveQuotes() {
    try {
      const res = await fetch('/api/live-quotes', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !Array.isArray(data.quotes) || !data.quotes.length) return;

      const batch = [];
      for (const q of data.quotes) {
        handleQuote(q, false);
        batch.push(state.quotes.get(normalizeSymbol(q.symbol)));
      }

      window.dispatchEvent(new CustomEvent('fhrydl:quotes-batch', { detail: batch.filter(Boolean) }));
    } catch (err) {
      console.warn('Gagal memuat live quotes:', err);
    }
  }

  function startBinanceWS() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const streams = Object.keys(BINANCE_STREAMS)
      .map(s => `${s.toLowerCase()}@ticker`)
      .join('/');
    const url = `wss://stream.binance.com:9443/stream?streams=${streams}`;

    try {
      const ws = new WebSocket(url);
      state.ws = ws;
      ws.onmessage = evt => {
        try {
          const msg = JSON.parse(evt.data);
          const d = msg && msg.data;
          if (!d || !d.s) return;
          const meta = BINANCE_STREAMS[d.s];
          if (!meta) return;
          handleQuote({
            symbol: meta.symbol,
            bid: Number(d.b || d.c),
            ask: Number(d.a || d.c),
            change: Number(d.P || 0),
            digits: meta.digits,
            source: 'binance-ws',
            updated_at: new Date().toISOString()
          });
        } catch (e) {}
      };
      ws.onclose = () => {
        if (state.ws === ws) state.ws = null;
        setTimeout(startBinanceWS, 4000);
      };
      ws.onerror = () => {
        try { ws.close(); } catch (e) {}
      };
    } catch (e) {}
  }

  function renderSavedAccounts() {
    const countEl = document.getElementById('mt5SavedCount');
    const listEl = document.getElementById('mt5SavedList');
    if (countEl) countEl.textContent = String(state.accounts.length);
    if (!listEl) return;

    if (!state.accounts.length) {
      listEl.innerHTML = '<span class="muted" style="font-size:0.78rem">Belum ada akun MT5 tersimpan.</span>';
      return;
    }

    const activeLogin = (state.account && String(state.account.login)) || state.activeLogin || String(state.accounts[0].login);
    const options = state.accounts.map((a, idx) => {
      const login = String(a.login);
      const cur = a.currency || 'USD';
      const selected = login === activeLogin ? 'selected' : '';
      return `<option value="${esc(login)}" ${selected}>Akun ${idx + 1}: ${esc(login)} (${fmtMoney(a.balance, cur)})</option>`;
    }).join('');

    listEl.innerHTML = `
      <select id="mt5AccountSelect" onchange="window.FHRYDL_LIVE.selectAccount(this.value)" style="flex:1;min-width:200px">
        ${options}
      </select>
      <button type="button" class="sm danger" onclick="window.FHRYDL_LIVE.removeSavedAccount('${esc(activeLogin)}')" title="Putuskan akun aktif">Putuskan</button>
    `;
  }

  function renderAccount(acc, accountsList = null) {
    if (Array.isArray(accountsList)) {
      state.accounts = accountsList;
    } else if (acc && acc.connected !== false) {
      const idx = state.accounts.findIndex(x => String(x.login) === String(acc.login));
      if (idx >= 0) state.accounts[idx] = acc;
      else if (state.accounts.length < 3) state.accounts.unshift(acc);
    }

    state.account = acc || null;
    if (acc && acc.login) {
      state.activeLogin = String(acc.login);
      try { localStorage.setItem('fhrydl_active_mt5_login', state.activeLogin); } catch (e) {}
    }

    renderSavedAccounts();

    const pill = document.getElementById('mt5ConnPill');
    const disc = document.getElementById('mt5DisconnectBtn');
    const msg = document.getElementById('mt5StatusMsg');
    const metaEl = document.getElementById('mt5AccountMeta');

    if (!acc || acc.connected === false) {
      if (pill) { pill.className = 'pill err'; pill.textContent = 'TERPUTUS'; }
      if (disc) disc.classList.add('hidden');
      if (msg) { msg.className = 'status hidden'; msg.textContent = ''; }
      if (metaEl) metaEl.textContent = 'Belum ada akun MT5 tertaut';

      ['mt5Bal', 'mt5Eq', 'mt5Margin', 'mt5Free', 'mt5Profit'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = '$0.00';
      });
      const updatedEl = document.getElementById('mt5-updated');
      if (updatedEl) updatedEl.textContent = '-';
      const posEl = document.getElementById('mt5-positions-body');
      if (posEl) posEl.innerHTML = '<tr><td colspan="7" class="muted">Tautkan akun MT5 Anda di atas untuk melihat posisi terbuka secara real-time.</td></tr>';

      window.dispatchEvent(new CustomEvent('fhrydl:mt5-update', { detail: null }));
      return;
    }

    const cur = acc.currency || 'USD';
    const hasEaData = Number(acc.balance) > 0 || Number(acc.equity) > 0 || (Array.isArray(acc.positions) && acc.positions.length > 0) || Boolean(acc.name);

    if (pill) {
      pill.className = hasEaData ? 'pill live' : 'pill demo';
      pill.textContent = hasEaData ? `TERHUBUNG (${acc.account_type || 'REAL'})` : 'MENUNGGU SINKRON';
    }
    if (disc) disc.classList.remove('hidden');
    if (msg) {
      msg.className = hasEaData ? 'status ok' : 'status err';
      msg.textContent = hasEaData
        ? `Terhubung Real-Time: ${acc.login} @ ${acc.server}${acc.name ? ' (' + acc.name + ')' : ''}`
        : `Akun ${acc.login} @ ${acc.server} tertaut. Masukkan Password Investor untuk sinkronisasi otomatis 24/7.`;
    }
    if (metaEl) {
      metaEl.textContent = `${acc.account_type || 'REAL'} · ${acc.login} @ ${acc.server}${acc.leverage ? ' · 1:' + acc.leverage : ''}`;
    }

    const map = {
      mt5Bal: fmtMoney(acc.balance, cur),
      mt5Eq: fmtMoney(acc.equity, cur),
      mt5Margin: fmtMoney(acc.margin, cur),
      mt5Free: fmtMoney(acc.free_margin, cur),
      mt5Profit: fmtMoney(acc.profit ?? (Number(acc.equity || 0) - Number(acc.balance || 0)), cur),
      'mt5-updated': acc.updated_at ? new Date(acc.updated_at).toLocaleTimeString('id-ID') : '-'
    };

    Object.entries(map).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    });

    const posEl = document.getElementById('mt5-positions-body');
    if (posEl && Array.isArray(acc.positions)) {
      posEl.innerHTML = acc.positions.length
        ? acc.positions.map(p => `
            <tr>
              <td class="num">${esc(p.ticket ?? '-')}</td>
              <td><strong>${esc(normalizeSymbol(p.symbol ?? '-'))}</strong>${p.raw_symbol && p.raw_symbol !== normalizeSymbol(p.symbol) ? ` <span class="muted" style="font-size:0.7em">(${esc(p.raw_symbol)})</span>` : ''}</td>
              <td><span class="badge ${String(p.type).toUpperCase() === 'BUY' ? 'buy' : 'sell'}">${esc(p.type ?? '-')}</span></td>
              <td class="num">${esc(p.volume ?? 0)}</td>
              <td class="num">${esc(p.open_price ?? '-')}</td>
              <td class="num">${esc(p.current_price ?? '-')}</td>
              <td class="num ${Number(p.profit) >= 0 ? 'text-good' : 'text-bad'}">${fmtMoney(p.profit, cur)}</td>
            </tr>`).join('')
        : '<tr><td colspan="7" class="muted">Tidak ada posisi terbuka saat ini.</td></tr>';
    }

    window.dispatchEvent(new CustomEvent('fhrydl:mt5-update', { detail: acc }));
  }

  async function getAuthHeaders(extra = {}) {
    const headers = { ...extra };
    try {
      if (window.FHRYDL_AUTH && typeof window.FHRYDL_AUTH.getIdToken === 'function') {
        const token = await window.FHRYDL_AUTH.getIdToken(false);
        if (token) headers.Authorization = `Bearer ${token}`;
      }
    } catch (e) {}
    return headers;
  }

  async function refreshAccount(login = '', check = false) {
    try {
      const targetLogin = login || state.activeLogin || '';
      const qs = new URLSearchParams();
      if (targetLogin) qs.set('login', targetLogin);
      if (check) qs.set('check', '1');
      const url = '/api/mt5-connect' + (qs.toString() ? '?' + qs.toString() : '');
      const headers = await getAuthHeaders();
      const res = await fetch(url, { cache: 'no-store', headers });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok) {
          renderAccount(data.account, Array.isArray(data.accounts) ? data.accounts : null);
          return data;
        }
      }
    } catch (e) {}
    return null;
  }

  async function loadMt5History(login = '', force = false) {
    try {
      const targetLogin = String(login || state.activeLogin || (state.account && state.account.login) || '').trim();
      if (!targetLogin) {
        state.history = [];
        state.historyLoaded = true;
        state.historyLogin = '';
        window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: [], login: '', loading: false, connected: false } }));
        return [];
      }
      if (!force && state.historyLoaded && state.historyLogin === targetLogin) {
        window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: state.history, login: targetLogin, loading: false, connected: true } }));
        return state.history;
      }
      window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: state.history, login: targetLogin, loading: true, connected: true } }));
      const qs = new URLSearchParams({ history: '1', login: targetLogin });
      const headers = await getAuthHeaders();
      const res = await fetch('/api/mt5-connect?' + qs.toString(), { cache: 'no-store', headers });
      if (!res.ok) {
        window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: [], login: targetLogin, loading: false, connected: true, error: true } }));
        return [];
      }
      const data = await res.json();
      if (data && data.ok) {
        if (data.account) {
          renderAccount(data.account, Array.isArray(data.accounts) ? data.accounts : null);
        }
        const list = Array.isArray(data.history) ? data.history : [];
        state.history = list;
        state.historyLoaded = true;
        state.historyLogin = targetLogin;
        window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: list, login: targetLogin, loading: false, connected: Boolean(data.account && data.account.connected) } }));
        return list;
      }
      window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: [], login: targetLogin, loading: false, connected: true, error: true } }));
    } catch (e) {
      window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: [], login: String(login || state.activeLogin || ''), loading: false, connected: Boolean(state.account && state.account.connected), error: true } }));
    }
    return [];
  }

  async function selectAccount(login) {
    state.activeLogin = String(login);
    state.history = [];
    state.historyLoaded = false;
    state.historyLogin = '';
    try { localStorage.setItem('fhrydl_active_mt5_login', state.activeLogin); } catch (e) {}
    const found = state.accounts.find(a => String(a.login) === state.activeLogin) || null;
    if (found) renderAccount(found, state.accounts);
    await refreshAccount(state.activeLogin, true);
    await loadMt5History(state.activeLogin, true);
  }

  async function removeSavedAccount(login) {
    await disconnectMt5(login);
  }

  async function connectMt5(login, server, password = '') {
    const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/mt5-connect', {
      method: 'POST',
      headers,
      body: JSON.stringify({ login, server, password })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Gagal menautkan akun MT5');
    }
    state.history = [];
    state.historyLoaded = false;
    state.historyLogin = '';
    renderAccount(data.account, Array.isArray(data.accounts) ? data.accounts : null);
    if (data.account && data.account.login) {
      loadMt5History(data.account.login, true);
    }
    return data;
  }

  async function disconnectMt5(login) {
    const targetLogin = login || (state.account && state.account.login) || '';
    if (!targetLogin) {
      state.history = [];
      state.historyLoaded = false;
      state.historyLogin = '';
      renderAccount(null, []);
      window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: [], login: '', loading: false, connected: false } }));
      return;
    }
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/mt5-connect?login=${encodeURIComponent(targetLogin)}`, {
      method: 'DELETE',
      headers
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal memutuskan akun MT5');
    }
    state.history = [];
    state.historyLoaded = false;
    state.historyLogin = '';
    if (state.activeLogin === String(targetLogin)) {
      state.activeLogin = data.account ? String(data.account.login) : '';
      try { localStorage.setItem('fhrydl_active_mt5_login', state.activeLogin); } catch (e) {}
    }
    renderAccount(data.account || null, Array.isArray(data.accounts) ? data.accounts : []);
    if (data.account && data.account.login) {
      loadMt5History(data.account.login, true);
    } else {
      window.dispatchEvent(new CustomEvent('fhrydl:mt5-history', { detail: { history: [], login: '', loading: false, connected: false } }));
    }
  }

  function cleanupSupabaseRealtime() {
    if (rtChannel && window.FHRYDL_AUTH && window.FHRYDL_AUTH.sb) {
      try { window.FHRYDL_AUTH.sb.removeChannel(rtChannel); } catch (e) {}
    }
    rtChannel = null;
    rtUserId = null;
  }

  async function initSupabaseRealtime() {
    const cfg = window.FHRYDL_CONFIG;
    if (!cfg || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) return;

    const sb = (window.FHRYDL_AUTH && window.FHRYDL_AUTH.sb)
      ? window.FHRYDL_AUTH.sb
      : window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

    const { data: { session } } = await sb.auth.getSession();
    if (!session) return;

    if (rtChannel && rtUserId === session.user.id) return;
    cleanupSupabaseRealtime();
    rtUserId = session.user.id;

    await refreshAccount();

    try {
      const { data: mqRows } = await sb
        .from('market_quotes')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(100);
      if (Array.isArray(mqRows) && mqRows.length) {
        const cutoff = Date.now() - 10 * 60 * 1000;
        mqRows.forEach(r => {
          if (r.updated_at && new Date(r.updated_at).getTime() >= cutoff) {
            handleQuote({ ...r, source: 'mt5' });
          }
        });
      }
    } catch (e) {}

    // FIX: Jangan menimpa akun aktif jika update realtime berasal dari akun non-aktif
    rtChannel = sb.channel('fhrydl-live-channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt5_accounts', filter: `user_id=eq.${session.user.id}` }, payload => {
        const updated = payload.new;
        if (!updated || !updated.login) return;
        const loginStr = String(updated.login);
        const { metaapi_account_id, metaapi_region, ...safe } = updated;
        safe.has_live_sync = Boolean(updated.connected && metaapi_account_id && metaapi_region === 'mtapi');

        if (safe.connected === false) {
          state.accounts = state.accounts.filter(x => String(x.login) !== loginStr);
          if (String(state.activeLogin) === loginStr) {
            const next = state.accounts[0] || null;
            renderAccount(next, state.accounts);
          } else {
            renderSavedAccounts();
          }
          return;
        }

        const idx = state.accounts.findIndex(x => String(x.login) === loginStr);
        if (idx >= 0) state.accounts[idx] = safe;
        else if (state.accounts.length < 3) state.accounts.unshift(safe);

        if (!state.activeLogin || String(state.activeLogin) === loginStr) {
          renderAccount(safe, state.accounts);
        } else {
          renderSavedAccounts();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'market_quotes' }, payload => {
        if (payload.new) handleQuote({ ...payload.new, source: 'mt5' });
      })
      .subscribe();
  }

  // Re-sinkronisasi akun MT5 otomatis setelah user login Firebase / bersihkan saat logout
  window.addEventListener('fhrydl:auth-event', (e) => {
    const ev = e.detail?.event;
    if (ev === 'SIGNED_IN' || ev === 'TOKEN_REFRESHED' || ev === 'INITIAL_SESSION') {
      refreshAccount();
    } else if (ev === 'SIGNED_OUT') {
      cleanupSupabaseRealtime();
      state.history = [];
      state.historyLoaded = false;
      state.historyLogin = '';
      renderAccount(null, []);
    }
  });

  window.FHRYDL_LIVE = {
    state,
    connectMt5,
    disconnectMt5,
    refreshAccount,
    selectAccount,
    removeSavedAccount,
    loadLiveQuotes,
    loadMt5History,
    normalizeSymbol
  };

  document.addEventListener('DOMContentLoaded', () => {
    setFeedBadge('connecting');
    loadLiveQuotes();
    setInterval(() => {
      if (!document.hidden) loadLiveQuotes();
    }, 5000);
    setInterval(() => {
      if (!document.hidden && state.account && state.account.connected && state.account.has_live_sync) {
        refreshAccount();
      }
    }, 5000);
    startBinanceWS();
    refreshAccount();
  });
})();
