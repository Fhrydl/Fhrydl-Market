// Vercel Serverless Function: /api/mt5-connect
// Menghubungkan & menyimpan hingga 3 akun MT5 asli per user via mt5.mtapi.io (tanpa MetaApi & tanpa PC).

const MTAPI_BASE = (process.env.MTAPI_BASE_URL || 'https://mt5.mtapi.io').replace(/\/+$/, '');
const MAX_ACCOUNTS_PER_USER = 3;

function fetchWithTimeout(url, options = {}, ms = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

// Normalisasi simbol untuk semua broker (JustMarkets .m, Exness m/c/r/z, IC Markets .raw/.pro, XM, HFM, dll.)
function normalizeSymbol(raw) {
  let s = String(raw ?? '').trim();
  if (!s || s === '-') return '-';

  // Hapus prefix '#' (mis. #AAPL, #BTCUSD)
  s = s.replace(/^#+/, '');

  // Hapus suffix bertanda pemisah titik/underscore/dash/plus (mis. XAUUSD.m, EURUSD.raw, GBPUSD_sb, USDJPY-std, XAUUSD+)
  s = s.replace(/(\.[A-Za-z0-9]{1,8}|_[A-Za-z0-9]{1,6}|-[A-Za-z0-9]{1,6}|\+)$/, '');

  // Hapus suffix 1 huruf kecil yang menempel langsung pada pair standar (mis. XAUUSDm, EURUSDc, GBPUSDz)
  if (/^[A-Z]{6}[a-z]$/.test(s) || /^(BTC|ETH|SOL|XRP|BNB|LTC|XAU|XAG|WTI|BRN)[A-Z]{3}[a-z]$/.test(s)) {
    s = s.slice(0, -1);
  }

  s = s.toUpperCase();
  // Hapus trailing suffix 1 huruf ('M'/'C'/'I'/'R'/'Z'/'S') pada pair 7 karakter (mis. XAUUSDM -> XAUUSD)
  if (/^[A-Z]{6}[MCIRZS]$/.test(s) && /^(EUR|GBP|USD|CHF|AUD|NZD|CAD|JPY|XAU|XAG|BTC|ETH|SOL|XRP|BNB|LTC)(USD|EUR|GBP|JPY|AUD|CAD|CHF|NZD)[MCIRZS]$/.test(s)) {
    s = s.slice(0, 6);
  }
  return s;
}

// FIX: Jangan bocorkan metaapi_account_id (token sesi mtapi.io) ke frontend
function sanitizeAccount(acc) {
  if (!acc || typeof acc !== 'object') return null;
  const { metaapi_account_id, metaapi_region, ...safe } = acc;
  return {
    ...safe,
    has_live_sync: Boolean(acc.connected && metaapi_account_id && metaapi_region === 'mtapi')
  };
}

function getPipSize(sym) {
  const s = normalizeSymbol(sym);
  if (s.includes('XAU') || s.includes('GOLD')) return 0.1;
  if (s.includes('XAG') || s.includes('SILVER')) return 0.01;
  if (s.endsWith('JPY')) return 0.01;
  if (/^(BTC|ETH|SOL|BNB|LTC|US30|US500|NAS100|USTEC|SPX|UK100|GER|JP225)/.test(s)) return 1;
  if (/OIL|WTI|BRN/.test(s)) return 0.01;
  return 0.0001;
}

function getCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function verifyUser(req, sbUrl, sbAnon) {
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
  const fbToken = bearer || getCookie(req.headers.cookie, 'fb-id-token');
  const sbToken = getCookie(req.headers.cookie, 'sb-access-token');

  // 1. Verifikasi Firebase ID Token (utama) via Google Identity Toolkit REST API
  const fbApiKey = String(process.env.FIREBASE_API_KEY || '').trim();
  if (fbToken && fbApiKey) {
    const res = await fetchWithTimeout(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: fbToken })
      },
      6000
    );
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const fbUser = data && Array.isArray(data.users) ? data.users[0] : null;
      if (fbUser && fbUser.localId) {
        return { id: fbUser.localId, email: fbUser.email || '', provider: 'firebase' };
      }
    }
  }

  // 2. Fallback opsional jika masih ada sesi lama Supabase
  const fallbackToken = sbToken || bearer;
  if (fallbackToken && sbUrl && sbAnon && !fbApiKey) {
    const res = await fetchWithTimeout(`${sbUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${fallbackToken}`, apikey: sbAnon }
    }, 6000);
    if (res.ok) return await res.json();
  }

  return null;
}

async function fetchUserAccounts(sbUrl, sbHeaders, userId) {
  const r = await fetchWithTimeout(
    `${sbUrl}/rest/v1/mt5_accounts?user_id=eq.${encodeURIComponent(userId)}&connected=eq.true&order=updated_at.desc&limit=${MAX_ACCOUNTS_PER_USER}`,
    { headers: sbHeaders },
    6000
  );
  if (!r.ok) return [];
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

async function syncHistoryFromMtApi(token, days = 90) {
  if (!token) return [];
  try {
    const to = new Date();
    const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
    const fromStr = from.toISOString().slice(0, 19);
    const toStr = to.toISOString().slice(0, 19);
    const url = `${MTAPI_BASE}/OrderHistory?id=${encodeURIComponent(token)}&from=${encodeURIComponent(fromStr)}&to=${encodeURIComponent(toStr)}`;
    const r = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 10000);
    if (!r.ok) return [];
    const raw = await r.json().catch(() => []);
    if (!Array.isArray(raw)) return [];

    return raw
      .filter(o => {
        const t = String(o.orderType ?? o.type ?? '').toUpperCase();
        const rawSym = String(o.symbol ?? '').trim();
        return rawSym && (t.includes('BUY') || t.includes('SELL'));
      })
      .map(o => {
        const rawSymbol = String(o.symbol ?? '-').trim();
        const symbol = normalizeSymbol(rawSymbol);
        const dir = String(o.orderType ?? o.type ?? '').toUpperCase().includes('SELL') ? 'SELL' : 'BUY';
        const openPrice = Number(o.openPrice ?? o.open_price ?? 0);
        const closePrice = Number(o.closePrice ?? o.close_price ?? 0);
        const profit = Number(o.profit ?? 0);
        const pip = getPipSize(symbol);
        const rawPips = pip > 0 && openPrice > 0 && closePrice > 0
          ? ((dir === 'BUY' ? closePrice - openPrice : openPrice - closePrice) / pip)
          : 0;
        const pips = Number(rawPips.toFixed(1));
        const closeTime = o.closeTime || o.close_time || o.openTime || o.open_time || '';
        const dateStr = closeTime ? String(closeTime).slice(0, 10) : '-';
        const digits = pip >= 1 ? 1 : pip === 0.1 ? 2 : pip === 0.01 ? 3 : 5;

        return {
          ticket: o.ticket ?? o.id ?? '-',
          date: dateStr,
          symbol,
          raw_symbol: rawSymbol,
          tf: 'MT5',
          dir,
          volume: Number(o.lots ?? o.volume ?? 0),
          entry: openPrice > 0 ? openPrice.toFixed(digits) : '-',
          exit: closePrice > 0 ? closePrice.toFixed(digits) : '-',
          pips,
          profit,
          status: profit >= 0 ? 'TP HIT' : 'SL HIT'
        };
      })
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 100);
  } catch (e) {
    return [];
  }
}

async function syncFromMtApi(token) {
  if (!token) return null;
  const headers = { Accept: 'application/json' };
  const [sumRes, ordRes] = await Promise.all([
    fetchWithTimeout(`${MTAPI_BASE}/AccountSummary?id=${encodeURIComponent(token)}`, { headers }, 8000),
    fetchWithTimeout(`${MTAPI_BASE}/OpenedOrders?id=${encodeURIComponent(token)}`, { headers }, 8000)
  ]);

  if (!sumRes.ok) return null;
  const sum = await sumRes.json().catch(() => null);
  if (!sum || typeof sum !== 'object' || sum.message) return null;

  const rawOrders = ordRes.ok ? await ordRes.json().catch(() => []) : [];
  const positions = Array.isArray(rawOrders)
    ? rawOrders.map(p => {
        const rawSym = String(p.symbol ?? '-').trim();
        return {
          ticket: p.ticket ?? p.id ?? '-',
          symbol: normalizeSymbol(rawSym),
          raw_symbol: rawSym,
          type: String(p.orderType ?? p.type ?? '').toUpperCase().includes('SELL') ? 'SELL' : 'BUY',
          volume: Number(p.lots ?? p.volume ?? 0),
          open_price: p.openPrice ?? p.open_price ?? '-',
          current_price: p.closePrice ?? p.currentPrice ?? p.current_price ?? '-',
          profit: Number(p.profit ?? 0)
        };
      })
    : [];

  const balance = Number(sum.balance ?? 0);
  const equity = Number(sum.equity ?? balance);
  const margin = Number(sum.margin ?? 0);
  const freeMargin = Number(sum.freeMargin ?? sum.free_margin ?? (equity - margin));

  return {
    name: String(sum.name || sum.userName || ''),
    currency: String(sum.currency || 'USD'),
    leverage: Number(sum.leverage || 0),
    account_type: sum.isDemo === true || String(sum.type || '').toLowerCase().includes('demo') ? 'DEMO' : 'REAL',
    balance,
    equity,
    margin,
    free_margin: freeMargin,
    profit: Number(sum.profit ?? (equity - balance)),
    positions,
    updated_at: new Date().toISOString()
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const sbUrl = process.env.SUPABASE_URL;
  const sbAnon = process.env.SUPABASE_ANON_KEY;
  const sbService = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!sbUrl || !sbAnon || !sbService) {
    return res.status(500).json({ error: 'Variabel Supabase belum lengkap di Vercel' });
  }

  const user = await verifyUser(req, sbUrl, sbAnon);
  if (!user || !user.id) {
    return res.status(401).json({ error: 'Sesi login tidak valid' });
  }

  const sbHeaders = {
    'Content-Type': 'application/json',
    apikey: sbService,
    Authorization: `Bearer ${sbService}`
  };

  if (req.method === 'GET') {
    const reqLogin = req.query.login ? String(req.query.login).trim() : '';
    const wantHistory = req.query.history === '1';
    const accounts = await fetchUserAccounts(sbUrl, sbHeaders, user.id);

    let acc = reqLogin
      ? accounts.find(a => String(a.login) === reqLogin) || accounts[0] || null
      : accounts[0] || null;

    let ready = false;
    let history = null;
    if (acc && acc.connected && acc.metaapi_account_id && acc.metaapi_region === 'mtapi') {
      try {
        if (wantHistory) {
          history = await syncHistoryFromMtApi(acc.metaapi_account_id, 90);
        }
        const fresh = await syncFromMtApi(acc.metaapi_account_id);
        if (fresh) {
          ready = true;
          await fetchWithTimeout(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(acc.login)}`, {
            method: 'PATCH',
            headers: sbHeaders,
            body: JSON.stringify(fresh)
          }, 6000);
          acc = { ...acc, ...fresh };
          const idx = accounts.findIndex(a => a.login === acc.login);
          if (idx >= 0) accounts[idx] = acc;
        }
      } catch (e) {}
    }

    const resp = {
      ok: true,
      ready: ready || Boolean(acc && Number(acc.balance) > 0),
      account: sanitizeAccount(acc),
      accounts: accounts.map(sanitizeAccount),
      max_accounts: MAX_ACCOUNTS_PER_USER,
      cloud_enabled: true
    };
    if (wantHistory) resp.history = Array.isArray(history) ? history : [];
    return res.status(200).json(resp);
  }

  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const login = String(body?.login || '').trim();
      const server = String(body?.server || '').trim();
      const password = String(body?.password || '').trim();

      if (!login || !server) {
        return res.status(400).json({ error: 'Nomor login dan server MT5 wajib diisi' });
      }
      if (!password) {
        return res.status(400).json({ error: 'Password Investor / Trading MT5 wajib diisi' });
      }

      const userAccounts = await fetchUserAccounts(sbUrl, sbHeaders, user.id);
      const alreadyLinked = userAccounts.some(a => String(a.login) === login);
      if (!alreadyLinked && userAccounts.length >= MAX_ACCOUNTS_PER_USER) {
        return res.status(400).json({
          error: `Batas maksimal ${MAX_ACCOUNTS_PER_USER} akun MT5 tercapai. Putuskan salah satu akun terlebih dahulu.`
        });
      }

      // 1. Konek langsung ke MT5 server via mt5.mtapi.io/ConnectEx
      const connectUrl = `${MTAPI_BASE}/ConnectEx?user=${encodeURIComponent(login)}&password=${encodeURIComponent(password)}&server=${encodeURIComponent(server)}`;
      const cRes = await fetchWithTimeout(connectUrl, { headers: { Accept: 'application/json' } }, 12000);
      const rawText = (await cRes.text()).trim();

      let parsedErr = null;
      if (rawText.startsWith('{')) {
        try {
          const obj = JSON.parse(rawText);
          if (obj.message || obj.error) parsedErr = obj.message || obj.error;
        } catch (e) {}
      }

      const mtToken = rawText.replace(/^"+|"+$/g, '').trim();
      if (!cRes.ok || parsedErr || !mtToken || mtToken.length < 8) {
        console.error('mtapi.io ConnectEx error:', cRes.status, rawText);
        return res.status(400).json({
          error: parsedErr || 'Gagal terhubung ke server MT5. Periksa Login, Server Broker, dan Password Anda.'
        });
      }

      // 2. Langsung tarik saldo asli & posisi terbuka
      const synced = await syncFromMtApi(mtToken);
      if (!synced) {
        return res.status(502).json({
          error: 'Terhubung ke MT5 namun gagal membaca ringkasan saldo akun. Silakan coba lagi.'
        });
      }

      const payload = {
        login,
        server,
        user_id: user.id,
        connected: true,
        metaapi_account_id: mtToken,
        metaapi_region: 'mtapi',
        ...synced
      };

      const upRes = await fetchWithTimeout(`${sbUrl}/rest/v1/mt5_accounts?on_conflict=login`, {
        method: 'POST',
        headers: { ...sbHeaders, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(payload)
      }, 6000);

      if (!upRes.ok) {
        const text = await upRes.text();
        return res.status(502).json({ error: 'Gagal menyimpan data akun MT5', detail: text });
      }
      const saved = await upRes.json();
      const acc = saved[0] || payload;
      const updatedAccounts = await fetchUserAccounts(sbUrl, sbHeaders, user.id);

      return res.status(200).json({
        ok: true,
        ready: true,
        account: sanitizeAccount(acc),
        accounts: updatedAccounts.map(sanitizeAccount),
        max_accounts: MAX_ACCOUNTS_PER_USER
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Server error' });
    }
  }

  if (req.method === 'DELETE') {
    const login = String(req.query.login || '').trim();
    if (!login) return res.status(400).json({ error: 'Parameter login wajib diisi' });

    // Ambil token dulu agar bisa di-disconnect dari mtapi.io jika didukung
    const existing = await fetchUserAccounts(sbUrl, sbHeaders, user.id);
    const target = existing.find(a => String(a.login) === login);
    if (target && target.metaapi_account_id && target.metaapi_region === 'mtapi') {
      try {
        await fetchWithTimeout(
          `${MTAPI_BASE}/Disconnect?id=${encodeURIComponent(target.metaapi_account_id)}`,
          { headers: { Accept: 'application/json' } },
          4000
        );
      } catch (e) {}
    }

    // FIX: Kosongkan metaapi_account_id saat akun diputuskan
    const delRes = await fetchWithTimeout(
      `${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(login)}&user_id=eq.${encodeURIComponent(user.id)}`,
      {
        method: 'PATCH',
        headers: sbHeaders,
        body: JSON.stringify({ connected: false, metaapi_account_id: '', metaapi_region: '' })
      },
      6000
    );
    if (!delRes.ok) {
      const text = await delRes.text();
      return res.status(502).json({ error: 'Gagal memutuskan akun MT5', detail: text });
    }
    const remaining = await fetchUserAccounts(sbUrl, sbHeaders, user.id);
    return res.status(200).json({
      ok: true,
      accounts: remaining.map(sanitizeAccount),
      account: sanitizeAccount(remaining[0] || null)
    });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
