// Vercel Serverless Function: /api/mt5-connect
// Menghubungkan & menyimpan hingga 3 akun MT5 asli per user via mt5.mtapi.io (tanpa MetaApi & tanpa PC).

const MTAPI_BASE = (process.env.MTAPI_BASE_URL || 'https://mt5.mtapi.io').replace(/\/+$/, '');
const MAX_ACCOUNTS_PER_USER = 3;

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
  const token = bearer || getCookie(req.headers.cookie, 'sb-access-token');
  if (!token) return null;

  const res = await fetch(`${sbUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: sbAnon }
  });
  if (!res.ok) return null;
  return await res.json();
}

async function fetchUserAccounts(sbUrl, sbHeaders, userId) {
  const r = await fetch(
    `${sbUrl}/rest/v1/mt5_accounts?user_id=eq.${encodeURIComponent(userId)}&connected=eq.true&order=updated_at.desc&limit=${MAX_ACCOUNTS_PER_USER}`,
    { headers: sbHeaders }
  );
  if (!r.ok) return [];
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

async function syncFromMtApi(token) {
  if (!token) return null;
  const headers = { Accept: 'application/json' };
  const [sumRes, ordRes] = await Promise.all([
    fetch(`${MTAPI_BASE}/AccountSummary?id=${encodeURIComponent(token)}`, { headers }),
    fetch(`${MTAPI_BASE}/OpenedOrders?id=${encodeURIComponent(token)}`, { headers })
  ]);

  if (!sumRes.ok) return null;
  const sum = await sumRes.json().catch(() => null);
  if (!sum || typeof sum !== 'object' || sum.message) return null;

  const rawOrders = ordRes.ok ? await ordRes.json().catch(() => []) : [];
  const positions = Array.isArray(rawOrders)
    ? rawOrders.map(p => ({
        ticket: p.ticket ?? p.id ?? '-',
        symbol: p.symbol ?? '-',
        type: String(p.orderType ?? p.type ?? '').toUpperCase().includes('SELL') ? 'SELL' : 'BUY',
        volume: Number(p.lots ?? p.volume ?? 0),
        open_price: p.openPrice ?? p.open_price ?? '-',
        current_price: p.closePrice ?? p.currentPrice ?? p.current_price ?? '-',
        profit: Number(p.profit ?? 0)
      }))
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
    const accounts = await fetchUserAccounts(sbUrl, sbHeaders, user.id);

    let acc = reqLogin
      ? accounts.find(a => String(a.login) === reqLogin) || accounts[0] || null
      : accounts[0] || null;

    let ready = false;
    if (acc && acc.connected && acc.metaapi_account_id && acc.metaapi_region === 'mtapi') {
      try {
        const fresh = await syncFromMtApi(acc.metaapi_account_id);
        if (fresh) {
          ready = true;
          await fetch(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(acc.login)}`, {
            method: 'PATCH',
            headers: sbHeaders,
            body: JSON.stringify(fresh)
          });
          acc = { ...acc, ...fresh };
          const idx = accounts.findIndex(a => a.login === acc.login);
          if (idx >= 0) accounts[idx] = acc;
        }
      } catch (e) {}
    }

    return res.status(200).json({
      ok: true,
      ready: ready || Boolean(acc && Number(acc.balance) > 0),
      account: acc,
      accounts,
      max_accounts: MAX_ACCOUNTS_PER_USER,
      cloud_enabled: true
    });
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
      const cRes = await fetch(connectUrl, { headers: { Accept: 'application/json' } });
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

      const upRes = await fetch(`${sbUrl}/rest/v1/mt5_accounts?on_conflict=login`, {
        method: 'POST',
        headers: { ...sbHeaders, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(payload)
      });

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
        account: acc,
        accounts: updatedAccounts,
        max_accounts: MAX_ACCOUNTS_PER_USER
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Server error' });
    }
  }

  if (req.method === 'DELETE') {
    const login = String(req.query.login || '').trim();
    if (!login) return res.status(400).json({ error: 'Parameter login wajib diisi' });

    const delRes = await fetch(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(login)}&user_id=eq.${encodeURIComponent(user.id)}`, {
      method: 'PATCH',
      headers: sbHeaders,
      body: JSON.stringify({ connected: false })
    });
    if (!delRes.ok) {
      const text = await delRes.text();
      return res.status(502).json({ error: 'Gagal memutuskan akun MT5', detail: text });
    }
    const remaining = await fetchUserAccounts(sbUrl, sbHeaders, user.id);
    return res.status(200).json({ ok: true, accounts: remaining, account: remaining[0] || null });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
