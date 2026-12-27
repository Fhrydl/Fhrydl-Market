// Vercel Serverless Function: /api/live-quotes
// Mengambil harga pasar real-time dari:
// 1. Supabase market_quotes (data real-time langsung dari terminal MT5 via EA)
// 2. Binance Public API (Crypto real-time tanpa API key)
// 3. Twelve Data API (Forex, Metals, Stocks jika TWELVE_DATA_API_KEY diset)
// 4. Open Exchange Rates fallback untuk Forex jika Twelve Data belum diset

const TWELVE_PAIRS = [
  { api: 'EUR/USD', symbol: 'EURUSD', digits: 5 },
  { api: 'GBP/USD', symbol: 'GBPUSD', digits: 5 },
  { api: 'USD/JPY', symbol: 'USDJPY', digits: 3 },
  { api: 'USD/CHF', symbol: 'USDCHF', digits: 5 },
  { api: 'USD/CAD', symbol: 'USDCAD', digits: 5 },
  { api: 'AUD/USD', symbol: 'AUDUSD', digits: 5 },
  { api: 'NZD/USD', symbol: 'NZDUSD', digits: 5 },
  { api: 'EUR/GBP', symbol: 'EURGBP', digits: 5 },
  { api: 'EUR/JPY', symbol: 'EURJPY', digits: 3 },
  { api: 'GBP/JPY', symbol: 'GBPJPY', digits: 3 },
  { api: 'XAU/USD', symbol: 'XAUUSD', digits: 2 },
  { api: 'XAG/USD', symbol: 'XAGUSD', digits: 3 }
];

const BINANCE_MAP = {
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

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const now = new Date().toISOString();
  const quoteMap = new Map();
  const sources = [];

  // 1. Ambil harga dari Binance Public API (Crypto real-time)
  try {
    const symsParam = encodeURIComponent(JSON.stringify(Object.keys(BINANCE_MAP)));
    const bRes = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${symsParam}`);
    if (bRes.ok) {
      const rows = await bRes.json();
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const meta = BINANCE_MAP[r.symbol];
          if (!meta) continue;
          const bid = Number(r.bidPrice || r.lastPrice);
          const ask = Number(r.askPrice || r.lastPrice);
          if (!Number.isFinite(bid) || bid <= 0) continue;
          quoteMap.set(meta.symbol, {
            symbol: meta.symbol,
            bid,
            ask: Number.isFinite(ask) && ask > 0 ? ask : bid,
            change: Number(r.priceChangePercent || 0),
            digits: meta.digits,
            source: 'binance',
            updated_at: now
          });
        }
        sources.push('binance');
      }
    }
  } catch (e) {}

  // 2. Ambil harga Forex & Metals dari Twelve Data (jika API key diset)
  const twelveKey = process.env.TWELVE_DATA_API_KEY;
  if (twelveKey) {
    try {
      const query = TWELVE_PAIRS.map(p => p.api).join(',');
      const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(query)}&apikey=${encodeURIComponent(twelveKey)}`;
      const tRes = await fetch(url);
      if (tRes.ok) {
        const data = await tRes.json();
        if (data && data.status !== 'error') {
          for (const p of TWELVE_PAIRS) {
            const row = data[p.api];
            const price = row && (row.close || row.price) ? Number(row.close || row.price) : null;
            if (price && Number.isFinite(price)) {
              quoteMap.set(p.symbol, {
                symbol: p.symbol,
                bid: price,
                ask: price,
                change: row.percent_change ? Number(row.percent_change) : undefined,
                digits: p.digits,
                source: 'twelvedata',
                updated_at: now
              });
            }
          }
          sources.push('twelvedata');
        }
      }
    } catch (e) {}
  } else {
    // Fallback Forex live tanpa API key (Open ER-API)
    try {
      const fxRes = await fetch('https://open.er-api.com/v6/latest/USD');
      if (fxRes.ok) {
        const fx = await fxRes.json();
        const r = fx && fx.rates ? fx.rates : null;
        if (r) {
          const calcCross = (base, quote) => {
            if (base === 'USD' && r[quote]) return r[quote];
            if (quote === 'USD' && r[base]) return 1 / r[base];
            if (r[base] && r[quote]) return r[quote] / r[base];
            return null;
          };
          const fxList = [
            ['EURUSD', 'EUR', 'USD', 5], ['GBPUSD', 'GBP', 'USD', 5],
            ['USDJPY', 'USD', 'JPY', 3], ['USDCHF', 'USD', 'CHF', 5],
            ['USDCAD', 'USD', 'CAD', 5], ['AUDUSD', 'AUD', 'USD', 5],
            ['NZDUSD', 'NZD', 'USD', 5], ['EURGBP', 'EUR', 'GBP', 5],
            ['EURJPY', 'EUR', 'JPY', 3], ['GBPJPY', 'GBP', 'JPY', 3],
            ['AUDJPY', 'AUD', 'JPY', 3], ['EURCHF', 'EUR', 'CHF', 5],
            ['USDSGD', 'USD', 'SGD', 5], ['USDTRY', 'USD', 'TRY', 4],
            ['USDMXN', 'USD', 'MXN', 4], ['USDZAR', 'USD', 'ZAR', 4]
          ];
          for (const [sym, b, q, digits] of fxList) {
            const val = calcCross(b, q);
            if (val && Number.isFinite(val)) {
              quoteMap.set(sym, {
                symbol: sym,
                bid: val,
                ask: val,
                digits,
                source: 'er-api',
                updated_at: now
              });
            }
          }
          sources.push('er-api');
        }
      }
    } catch (e) {}
  }

  // 3. Prioritas Tertinggi: Ambil harga langsung dari MT5 EA di Supabase market_quotes
  const sbUrl = process.env.SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (sbUrl && sbKey) {
    try {
      const sbRes = await fetch(`${sbUrl}/rest/v1/market_quotes?select=*&order=updated_at.desc&limit=200`, {
        headers: {
          apikey: sbKey,
          Authorization: `Bearer ${sbKey}`
        }
      });
      if (sbRes.ok) {
        const rows = await sbRes.json();
        if (Array.isArray(rows) && rows.length > 0) {
          const cutoff = Date.now() - 10 * 60 * 1000; // 10 menit terakhir dianggap fresh dari MT5
          let mt5Used = false;
          for (const row of rows) {
            const ts = row.updated_at ? new Date(row.updated_at).getTime() : 0;
            if (ts >= cutoff && row.symbol && Number(row.bid) > 0) {
              quoteMap.set(row.symbol, {
                symbol: row.symbol,
                bid: Number(row.bid),
                ask: Number(row.ask || row.bid),
                spread: Number(row.spread || 0),
                digits: Number(row.digits || 5),
                source: 'mt5',
                updated_at: row.updated_at
              });
              mt5Used = true;
            }
          }
          if (mt5Used) sources.unshift('mt5');
        }
      }
    } catch (e) {}
  }

  const quotes = Array.from(quoteMap.values());
  if (quotes.length === 0) {
    return res.status(502).json({ ok: false, error: 'Semua sumber live quote gagal merespons' });
  }

  return res.status(200).json({ ok: true, sources, quotes, updated_at: now });
}
