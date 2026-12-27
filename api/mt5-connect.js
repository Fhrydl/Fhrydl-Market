// Vercel Serverless Function: /api/mt5-connect
// Mengambil status akun MT5 asli dari Supabase & menautkan/memutuskan akun MT5 untuk user terautentikasi.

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
    return res.status(500).json({ error: 'Variabel Supabase (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY) belum lengkap di Vercel' });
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
    const login = req.query.login ? String(req.query.login).trim() : '';
    const filter = login
      ? `login=eq.${encodeURIComponent(login)}`
      : `or=(user_id.eq.${encodeURIComponent(user.id)},connected.eq.true)`;
    const r = await fetch(`${sbUrl}/rest/v1/mt5_accounts?${filter}&order=updated_at.desc&limit=1`, { headers: sbHeaders });
    if (!r.ok) {
      const text = await r.text();
      return res.status(502).json({ error: 'Gagal membaca mt5_accounts', detail: text });
    }
    const rows = await r.json();
    return res.status(200).json({ ok: true, account: rows[0] || null });
  }

  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const login = String(body?.login || '').trim();
      const server = String(body?.server || '').trim();
      if (!login || !server) {
        return res.status(400).json({ error: 'Nomor login dan server MT5 wajib diisi' });
      }

      // Cek apakah akun sudah pernah mengirim data real-time dari EA
      const existRes = await fetch(`${sbUrl}/rest/v1/mt5_accounts?login=eq.${encodeURIComponent(login)}&limit=1`, { headers: sbHeaders });
      const existing = existRes.ok ? await existRes.json() : [];
      const current = existing[0] || null;

      const payload = {
        login,
        server,
        user_id: user.id,
        connected: true,
        balance: current ? Number(current.balance || 0) : 0,
        equity: current ? Number(current.equity || 0) : 0,
        margin: current ? Number(current.margin || 0) : 0,
        free_margin: current ? Number(current.free_margin || 0) : 0,
        profit: current ? Number(current.profit || 0) : 0,
        positions: current && Array.isArray(current.positions) ? current.positions : [],
        updated_at: current && current.updated_at ? current.updated_at : new Date().toISOString()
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
      return res.status(200).json({
        ok: true,
        account: saved[0] || payload,
        has_live_ea_data: Boolean(current && Number(current.balance) > 0)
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
