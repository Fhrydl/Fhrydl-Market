// Vercel Serverless Function: /api/mt5-webhook
// Menerima data akun dari Expert Advisor (EA) MetaTrader 5 via WebRequest POST.
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { login, server, balance, equity, margin, free_margin, positions } = body || {};
    if (!login) return res.status(400).json({ error: 'Field login MT5 wajib diisi' });

    // Opsional: teruskan ke Supabase REST API jika ENV diset di Vercel
    const sbUrl = process.env.SUPABASE_URL;
    const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
    if (sbUrl && sbKey) {
      await fetch(`${sbUrl}/rest/v1/mt5_accounts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: sbKey,
          Authorization: `Bearer ${sbKey}`,
          Prefer: 'resolution=merge-duplicates'
        },
        body: JSON.stringify({
          login: String(login),
          server: server || '',
          balance: Number(balance || 0),
          equity: Number(equity || 0),
          margin: Number(margin || 0),
          free_margin: Number(free_margin || 0),
          positions: positions || [],
          updated_at: new Date().toISOString()
        })
      });
    }

    return res.status(200).json({ ok: true, login, received_at: new Date().toISOString() });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Server error' });
  }
}
