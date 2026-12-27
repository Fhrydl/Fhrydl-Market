// Vercel Serverless Function: /api/mt5-connect
// Menghubungkan & menyimpan hingga 3 akun MT5 asli per user via MetaApi Cloud (24/7 tanpa PC).

const PROVISIONING_BASE = 'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai';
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

function randomTxId() {
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function findExistingMetaApiAccount(login, server, metaToken) {
  const r = await fetch(`${PROVISIONING_BASE}/users/current/accounts`, {
    headers: { 'auth-token': metaToken, Accept: 'application/json' }
  });
  if (!r.ok) return null;
  const list = await r.json();
  if (!Array.isArray(list)) return null;
  return list.find(a =>
    String(a.login) === String(login) &&
    String(a.server || '').toLowerCase() === String(server).toLowerCase()
  ) || null;
}

async function syncFromMetaApi(account, metaToken) {
  if (!metaToken || !account || !account.metaapi_account_id) return null;
  const region = account.metaapi_region || 'new-york';
  const base = `https://mt-client-api-v1.${region}.agiliumtrade.agiliumtrade.ai`;
  const headers = { 'auth-token': metaToken, Accept: 'application/json' };

  const [infoRes, posRes] = await Promise.all([
    fetch(`${base}/users/current/accounts/${encodeURIComponent(account.metaapi_account_id)}/account-information`, { headers }),
    fetch(`${base}/users/current/accounts/${encodeURIComponent(account.metaapi_account_id)}/positions`, { headers })
  ]);

  if (!infoRes.ok) return null;
  const info = await infoRes.json();
  const rawPos = posRes.ok ? await posRes.json() : [];

  const positions = Array.isArray(rawPos)
    ? rawPos.map(p => ({
        ticket: p.id || '-',
        symbol: p.symbol || '-',
        type: String(p.type || '').includes('BUY') ? 'BUY' : 'SELL',
        volume: Number(p.volume || 0),
        open_price: p.openPrice ?? '-',
        current_price: p.currentPrice ?? '-',
        profit: Number(p.profit || 0)
      }))
    : [];

  return {
    name: info.name || account.name || '',
    currency: info.currency || account.currency || 'USD',
    leverage: Number(info.leverage || account.leverage || 0),
    account_type: String(info.type || '').toLowerCase().includes('demo') ? 'DEMO' : 'REAL',
    balance: Number(info.balance ?? account.balance ?? 0),
    equity: Number(info.equity ?? account.equity ?? 0),
    margin: Number(info.margin ?? 0),
    free_margin: Number(info.freeMargin ?? 0),
    profit: Number((info.equity ?? 0) - (info.balance ?? 0)),
    positions,
    updated_at: new Date().toISOString()
  };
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
  const metaToken = process.env.METAAPI_TOKEN || '';

  if (req.method === 'GET') {
    const reqLogin = req.query.login ? String(req.query.login).trim() : '';
    const accounts = await fetchUserAccounts(sbUrl, sbHeaders, user.id);

    let acc = reqLogin
      ? accounts.find(a => String(a.login) === reqLogin) || accounts[0] || null
      : accounts[0] || null;

    let ready = false;
    let metaState = '';
    let connStatus = '';

    if (acc && acc.connected && acc.metaapi_account_id && metaToken && acc.metaapi_account_id.length > 8) {
      try {
        const detRes = await fetch(`${PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(acc.metaapi_account_id)}`, {
          headers: { 'auth-token': metaToken, Accept: 'application/json' }
        });
        if (detRes.ok) {
          const det = await detRes.json();
          metaState = det.state || '';
          connStatus = det.connectionStatus || '';
          if (det.region && det.region !== acc.metaapi_region) {
            acc.metaapi_region = det.region;
          }
          if (metaState === 'UNDEPLOYED' || metaState === 'CREATED') {
            await fetch(`${PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(acc.metaapi_account_id)}/deploy`, {
              method: 'POST',
              headers: { 'auth-token': metaToken }
            }).catch(() => {});
          }
        }

        const fresh = await syncFromMetaApi(acc, metaToken);
        if (fresh) {
          ready = true;
          await fetch(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(acc.login)}`, {
            method: 'PATCH',
            headers: sbHeaders,
            body: JSON.stringify({ ...fresh, metaapi_region: acc.metaapi_region })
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
      state: metaState,
      connectionStatus: connStatus,
      account: acc,
      accounts,
      max_accounts: MAX_ACCOUNTS_PER_USER,
      cloud_enabled: Boolean(metaToken)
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
        return res.status(400).json({ error: 'Password Investor wajib diisi untuk koneksi Cloud 24/7' });
      }
      if (!metaToken) {
        return res.status(500).json({ error: 'METAAPI_TOKEN belum dikonfigurasi di Vercel' });
      }

      // Cek batas maksimal 3 akun per user
      const userAccounts = await fetchUserAccounts(sbUrl, sbHeaders, user.id);
      const alreadyLinked = userAccounts.some(a => String(a.login) === login);
      if (!alreadyLinked && userAccounts.length >= MAX_ACCOUNTS_PER_USER) {
        return res.status(400).json({
          error: `Batas maksimal ${MAX_ACCOUNTS_PER_USER} akun MT5 tercapai. Putuskan salah satu akun terlebih dahulu.`
        });
      }

      // 1. Cek apakah akun sudah ada di MetaApi agar tidak duplikat
      let metaAcc = await findExistingMetaApiAccount(login, server, metaToken);
      let metaAccountId = metaAcc?.id || '';
      let metaRegion = metaAcc?.region || '';

      let resolvedServer = server;
      if (!metaAccountId) {
        const tryCreate = async (srvName) => {
          const txId = randomTxId();
          let pRes = null;
          let pData = {};
          for (let attempt = 0; attempt < 3; attempt++) {
            pRes = await fetch(`${PROVISIONING_BASE}/users/current/accounts`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'auth-token': metaToken,
                'transaction-id': txId
              },
              body: JSON.stringify({
                login,
                password,
                name: `FHRYDL-${login}`,
                server: srvName,
                platform: 'mt5',
                magic: 0,
                type: 'cloud-g2'
              })
            });
            pData = await pRes.json().catch(() => ({}));
            if (pRes.status !== 202) break;
            await sleep(1500);
          }
          return { pRes, pData };
        };

        let { pRes: provRes, pData: provData } = await tryCreate(resolvedServer);

        // Jika nama server berbeda format di MetaApi (mis. JustMarkets-Demo6 -> JustMarkets-DEM06), otomatis coba saran pertama
        if ((!provRes.ok && provRes.status !== 202) && typeof provData.message === 'string') {
          const m = provData.message.match(/Suggested server names:\s*([^.()\n]+)/i);
          if (m && m[1]) {
            const firstSuggested = m[1].split(',')[0].trim();
            if (firstSuggested && firstSuggested !== resolvedServer) {
              const existingSuggested = await findExistingMetaApiAccount(login, firstSuggested, metaToken);
              if (existingSuggested && existingSuggested.id) {
                resolvedServer = firstSuggested;
                metaAccountId = existingSuggested.id;
                metaRegion = existingSuggested.region || '';
              } else {
                const retry = await tryCreate(firstSuggested);
                provRes = retry.pRes;
                provData = retry.pData;
                if (provRes.ok || provRes.status === 202) {
                  resolvedServer = firstSuggested;
                }
              }
            }
          }
        }

        if (!metaAccountId) {
          if (!provRes.ok && provRes.status !== 202) {
            console.error('MetaApi provisioning error:', provRes.status, JSON.stringify(provData));
            return res.status(400).json({
              error: provData.message || 'Gagal menghubungkan ke broker MT5. Periksa kembali Login, Server, dan Password Investor.'
            });
          }

          if (provData.id && String(provData.id).length > 8) {
            metaAccountId = provData.id;
          } else {
            metaAcc = await findExistingMetaApiAccount(login, resolvedServer, metaToken);
            metaAccountId = metaAcc?.id || '';
            metaRegion = metaAcc?.region || '';
          }
        }
      }

      if (!metaAccountId) {
        return res.status(502).json({ error: 'MetaApi belum mengembalikan ID akun. Coba tekan Tautkan Akun sekali lagi.' });
      }

      // 2. Pastikan akun di-deploy & ambil region
      const detRes = await fetch(`${PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(metaAccountId)}`, {
        headers: { 'auth-token': metaToken, Accept: 'application/json' }
      });
      let metaState = '';
      let connStatus = '';
      if (detRes.ok) {
        const det = await detRes.json();
        metaRegion = det.region || metaRegion || 'new-york';
        metaState = det.state || '';
        connStatus = det.connectionStatus || '';
        if (metaState !== 'DEPLOYED') {
          await fetch(`${PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(metaAccountId)}/deploy`, {
            method: 'POST',
            headers: { 'auth-token': metaToken }
          }).catch(() => {});
        }
      }

      // 3. Coba sinkron awal jika sudah langsung terkoneksi
      let cloudSynced = null;
      try {
        cloudSynced = await syncFromMetaApi({ metaapi_account_id: metaAccountId, metaapi_region: metaRegion }, metaToken);
      } catch (e) {}

      const payload = {
        login,
        server: resolvedServer,
        user_id: user.id,
        connected: true,
        metaapi_account_id: metaAccountId,
        metaapi_region: metaRegion,
        name: cloudSynced?.name ?? '',
        currency: cloudSynced?.currency ?? 'USD',
        leverage: cloudSynced?.leverage ?? 0,
        account_type: cloudSynced?.account_type ?? 'REAL',
        balance: cloudSynced?.balance ?? 0,
        equity: cloudSynced?.equity ?? 0,
        margin: cloudSynced?.margin ?? 0,
        free_margin: cloudSynced?.free_margin ?? 0,
        profit: cloudSynced?.profit ?? 0,
        positions: cloudSynced?.positions ?? [],
        updated_at: cloudSynced?.updated_at ?? new Date().toISOString()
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
        ready: Boolean(cloudSynced),
        state: metaState,
        connectionStatus: connStatus,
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
