// Vercel Serverless Function: /api/mt5-connect
// Mengambil status akun MT5 asli dari Supabase & menghubungkan akun MT5 langsung via MetaApi Cloud (tanpa PC/EA)
// atau melalui EA Bridge (FhrydlBridge.mq5).

const PROVISIONING_BASE = 'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai';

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
    const login = req.query.login ? String(req.query.login).trim() : '';
    const filter = login
      ? `login=eq.${encodeURIComponent(login)}`
      : `connected=eq.true`;
    const r = await fetch(`${sbUrl}/rest/v1/mt5_accounts?${filter}&order=updated_at.desc&limit=1`, { headers: sbHeaders });
    if (!r.ok) {
      const text = await r.text();
      return res.status(502).json({ error: 'Gagal membaca mt5_accounts', detail: text });
    }
    const rows = await r.json();
    let acc = rows[0] || null;

    // Jika akun terhubung via MetaApi Cloud, tarik saldo & posisi terbaru secara live
    if (acc && acc.connected && acc.metaapi_account_id && metaToken) {
      try {
        const fresh = await syncFromMetaApi(acc, metaToken);
        if (fresh) {
          await fetch(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(acc.login)}`, {
            method: 'PATCH',
            headers: sbHeaders,
            body: JSON.stringify(fresh)
          });
          acc = { ...acc, ...fresh };
        }
      } catch (e) {}
    }

    return res.status(200).json({ ok: true, account: acc, cloud_enabled: Boolean(metaToken) });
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

      const existRes = await fetch(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(login)}&limit=1`, { headers: sbHeaders });
      const existing = existRes.ok ? await existRes.json() : [];
      const current = existing[0] || null;

      let metaAccountId = current?.metaapi_account_id || '';
      let metaRegion = current?.metaapi_region || '';
      let cloudSynced = null;

      // Jika password diisi & METAAPI_TOKEN tersedia, hubungkan langsung ke Cloud MT5 (tanpa PC/EA)
      if (password && metaToken) {
        const provRes = await fetch(`${PROVISIONING_BASE}/users/current/accounts`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'auth-token': metaToken,
            'transaction-id': randomTxId()
          },
          body: JSON.stringify({
            login,
            password,
            name: `FHRYDL-${login}`,
            server,
            platform: 'mt5',
            magic: 0,
            type: 'cloud-g2'
          })
        });
        const provData = await provRes.json().catch(() => ({}));
        if (!provRes.ok && provRes.status !== 202) {
          return res.status(400).json({ error: provData.message || 'Gagal menghubungkan ke Cloud MT5 MetaApi' });
        }
        if (provData.id) {
          metaAccountId = provData.id;
          // Ambil region akun dari MetaApi
          const detRes = await fetch(`${PROVISIONING_BASE}/users/current/accounts/${encodeURIComponent(metaAccountId)}`, {
            headers: { 'auth-token': metaToken }
          });
          if (detRes.ok) {
            const det = await detRes.json();
            metaRegion = det.region || 'new-york';
          }
          try {
            cloudSynced = await syncFromMetaApi({ metaapi_account_id: metaAccountId, metaapi_region: metaRegion }, metaToken);
          } catch (e) {}
        }
      }

      const payload = {
        login,
        server,
        user_id: user.id,
        connected: true,
        metaapi_account_id: metaAccountId,
        metaapi_region: metaRegion,
        name: cloudSynced?.name ?? current?.name ?? '',
        currency: cloudSynced?.currency ?? current?.currency ?? 'USD',
        leverage: cloudSynced?.leverage ?? current?.leverage ?? 0,
        account_type: cloudSynced?.account_type ?? current?.account_type ?? 'REAL',
        balance: cloudSynced?.balance ?? (current ? Number(current.balance || 0) : 0),
        equity: cloudSynced?.equity ?? (current ? Number(current.equity || 0) : 0),
        margin: cloudSynced?.margin ?? (current ? Number(current.margin || 0) : 0),
        free_margin: cloudSynced?.free_margin ?? (current ? Number(current.free_margin || 0) : 0),
        profit: cloudSynced?.profit ?? (current ? Number(current.profit || 0) : 0),
        positions: cloudSynced?.positions ?? (current && Array.isArray(current.positions) ? current.positions : []),
        updated_at: cloudSynced?.updated_at ?? (current?.updated_at || new Date().toISOString())
      };

      const upRes = await fetch(`${sbUrl}/rest/v1/mt5_accounts?on_conflict=login`, {
        method: 'POST',
        headers: { ...sbHeaders, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(payload)
      });

      if (!upRes.ok) {
        const text = await upRes.text();
        return res.status(502).json({ error: 'Gagal menautkan akun MT5', detail: text });
      }
      const saved = await upRes.json();
      const acc = saved[0] || payload;
      return res.status(200).json({
        ok: true,
        account: acc,
        cloud_enabled: Boolean(metaToken),
        has_live_ea_data: Boolean(Number(acc.balance) > 0 || acc.metaapi_account_id)
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Server error' });
    }
  }

  if (req.method === 'DELETE') {
    const login = String(req.query.login || '').trim();
    if (!login) return res.status(400).json({ error: 'Parameter login wajib diisi' });

    const delRes = await fetch(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(login)}`, {
      method: 'PATCH',
      headers: sbHeaders,
      body: JSON.stringify({ connected: false })
    });
    if (!delRes.ok) {
      const text = await delRes.text();
      return res.status(502).json({ error: 'Gagal memutuskan akun MT5', detail: text });
    }
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
