// Vercel Serverless Function: /api/live-quotes
// Mengambil harga pasar real-time (Forex, Emas, Kripto) dari Twelve Data
// dengan cache 60 detik di Vercel Edge agar kuota gratis tetap awet.

const PAIRS = [
  { api: 'EUR/USD', symbol: 'EURUSD', digits: 5 },
  { api: 'GBP/USD', symbol: 'GBPUSD', digits: 5 },
  { api: 'USD/JPY', symbol: 'USDJPY', digits: 3 },
  { api: 'XAU/USD', symbol: 'XAUUSD', digits: 2 },
  { api: 'BTC/USD', symbol: 'BTCUSD', digits: 2 }
];

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=30');

  const apiKey = process.env.TWELVE_DATA_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'TWELVE_DATA_API_KEY belum diset di Vercel' });
  }

  try {
    const query = PAIRS.map(p => p.api).join(',');
    const url = `https://api.twelvedata.com/price?symbol=${encodeURIComponent(query)}&apikey=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url);
    const data = await r.json();

    if (!r.ok || data.status === 'error') {
      return res.status(502).json({ error: data.message || 'Gagal mengambil harga dari Twelve Data' });
    }

    const now = new Date().toISOString();
    const quotes = PAIRS.map(p => {
      const row = data[p.api];
      const price = row && row.price ? Number(row.price) : null;
      return {
        symbol: p.symbol,
        bid: price,
        ask: price,
        digits: p.digits,
        updated_at: now
      };
    }).filter(q => q.bid !== null && !Number.isNaN(q.bid));

    return res.status(200).json({ ok: true, quotes, updated_at: now });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Server error' });
  }
}
