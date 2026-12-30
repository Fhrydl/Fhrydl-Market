// Vercel Serverless Function: /api/mt5-webhook
// Menerima data akun real-time (balance, equity, margin, positions) + harga pasar dari EA MetaTrader 5.
import crypto from 'node:crypto';

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-webhook-secret');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // FIX: Fail-closed — wajib set MT5_WEBHOOK_SECRET di Vercel & kirim header x-webhook-secret dari EA
  const secret = process.env.MT5_WEBHOOK_SECRET;
  if (!secret) {
    return res.status(500).json({ error: 'MT5_WEBHOOK_SECRET belum dikonfigurasi di environment server' });
  }
  const provided = req.headers['x-webhook-secret'] || '';
  if (!provided || !safeEqual(provided, secret)) {
    return res.status(401).json({ error: 'Invalid webhook secret' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const {
      login,
      server = '',
      name = '',
      currency = 'USD',
      leverage = 0,
      account_type = 'REAL',
      balance = 0,
      equity = 0,
      margin = 0,
      free_margin = 0,
      profit = 0,
      positions = [],
      quotes = []
    } = body || {};

    if (!login) {
      return res.status(400).json({ error: 'Field login MT5 wajib diisi' });
    }

    const sbUrl = process.env.SUPABASE_URL;
    const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!sbUrl || !sbKey) {
      return res.status(500).json({ error: 'SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diset di Vercel' });
    }

    const now = new Date().toISOString();
    const headers = {
      'Content-Type': 'application/json',
      apikey: sbKey,
      Authorization: `Bearer ${sbKey}`,
      Prefer: 'resolution=merge-duplicates,return=minimal'
    };

    // 1. Upsert data akun MT5 real-time
    const accRes = await fetch(`${sbUrl}/rest/v1/mt5_accounts?on_conflict=login`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        login: String(login),
        server: String(server),
        name: String(name),
        currency: String(currency),
        leverage: Number(leverage || 0),
        account_type: String(account_type || 'REAL'),
        balance: Number(balance),
        equity: Number(equity),
        margin: Number(margin),
        free_margin: Number(free_margin),
        profit: Number(profit),
        positions: Array.isArray(positions) ? positions : [],
        connected: true,
        updated_at: now
      })
    });

    if (!accRes.ok) {
      const text = await accRes.text();
      return res.status(502).json({ error: 'Gagal simpan mt5_accounts', detail: text });
    }

    // 2. Upsert harga pasar broker MT5 (jika dikirim oleh EA)
    if (Array.isArray(quotes) && quotes.length > 0) {
      const rows = quotes
        .filter(q => q && q.symbol)
        .map(q => ({
          symbol: String(q.symbol),
          bid: Number(q.bid || 0),
          ask: Number(q.ask || 0),
          spread: Number(q.spread || 0),
          digits: Number(q.digits || 5),
          updated_at: now
        }));

      if (rows.length > 0) {
        const qRes = await fetch(`${sbUrl}/rest/v1/market_quotes?on_conflict=symbol`, {
          method: 'POST',
          headers,
          body: JSON.stringify(rows)
        });
        if (!qRes.ok) {
          const text = await qRes.text();
          return res.status(502).json({ error: 'Gagal simpan market_quotes', detail: text });
        }
      }
    }

    return res.status(200).json({ ok: true, login: String(login), quotes_count: quotes.length, received_at: now });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Server error' });
  }
}
