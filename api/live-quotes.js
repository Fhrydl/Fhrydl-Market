// Vercel Serverless Function: /api/live-quotes
// Prioritas sumber (deterministik & tahan blokir IP Vercel):
// 1. Binance Public API > CoinGecko Public API (Crypto)
// 2. Frankfurter API (ECB) > Open ER-API (Forex)
// 3. Yahoo Finance Chart API (Gold, Silver, Oil, Indices, fallback Forex/Crypto)
// 4. Twelve Data API (opsional jika TWELVE_DATA_API_KEY diset)
// 5. Supabase market_quotes (Prioritas Tertinggi jika MT5 EA aktif)

const COINGECKO_MAP = {
  bitcoin: { symbol: 'BTCUSD', digits: 2 },
  ethereum: { symbol: 'ETHUSD', digits: 2 },
  solana: { symbol: 'SOLUSD', digits: 2 },
  ripple: { symbol: 'XRPUSD', digits: 4 },
  binancecoin: { symbol: 'BNBUSD', digits: 2 },
  litecoin: { symbol: 'LTCUSD', digits: 2 },
  dogecoin: { symbol: 'DOGEUSD', digits: 4 },
  cardano: { symbol: 'ADAUSD', digits: 4 },
  polkadot: { symbol: 'DOTUSD', digits: 3 },
  'avalanche-2': { symbol: 'AVAXUSD', digits: 2 }
};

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

const YAHOO_QUOTES = [
  { y: 'GC=F', symbol: 'XAUUSD', digits: 2 },
  { y: 'SI=F', symbol: 'XAGUSD', digits: 3 },
  { y: 'CL=F', symbol: 'USOIL', digits: 2 },
  { y: 'BZ=F', symbol: 'UKOIL', digits: 2 },
  { y: '^DJI', symbol: 'US30', digits: 1 },
  { y: '^NDX', symbol: 'NAS100', digits: 1 },
  { y: '^GSPC', symbol: 'SPX500', digits: 1 },
  { y: 'BTC-USD', symbol: 'BTCUSD', digits: 2 },
  { y: 'ETH-USD', symbol: 'ETHUSD', digits: 2 },
  { y: 'EURUSD=X', symbol: 'EURUSD', digits: 5 },
  { y: 'GBPUSD=X', symbol: 'GBPUSD', digits: 5 },
  { y: 'USDJPY=X', symbol: 'USDJPY', digits: 3 }
];

function fetchWithTimeout(url, options = {}, ms = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, {
    ...options,
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; FhrydlMarket/1.0)',
      Accept: 'application/json',
      ...(options.headers || {})
    },
    signal: controller.signal
  }).finally(() => clearTimeout(timer));
}

function ratesToQuotes(r, source, now) {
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
  const out = [];
  for (const [sym, b, q, digits] of fxList) {
    const val = calcCross(b, q);
    if (val && Number.isFinite(val)) {
      out.push({ symbol: sym, bid: val, ask: val, digits, source, updated_at: now });
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=10, stale-while-revalidate=30');

  const now = new Date().toISOString();
  const quoteMap = new Map();
  const sources = [];

  // FIX: Ambil semua sumber ke array terpisah dulu agar merge prioritas deterministik (bebas race condition)
  const [cgRes, binRes, frankRes, erRes] = await Promise.allSettled([
    (async () => {
      const ids = Object.keys(COINGECKO_MAP).join(',');
      const r = await fetchWithTimeout(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_change=true`);
      if (!r.ok) return [];
      const data = await r.json();
      const out = [];
      for (const [id, meta] of Object.entries(COINGECKO_MAP)) {
        const row = data && data[id];
        const price = Number(row && row.usd);
        if (!Number.isFinite(price) || price <= 0) continue;
        out.push({
          symbol: meta.symbol, bid: price, ask: price,
          change: Number(row.usd_24h_change || 0),
          digits: meta.digits, source: 'coingecko', updated_at: now
        });
      }
      return out;
    })(),

    (async () => {
      const symsParam = encodeURIComponent(JSON.stringify(Object.keys(BINANCE_MAP)));
      const r = await fetchWithTimeout(`https://api.binance.com/api/v3/ticker/24hr?symbols=${symsParam}`);
      if (!r.ok) return [];
      const rows = await r.json();
      if (!Array.isArray(rows)) return [];
      const out = [];
      for (const row of rows) {
        const meta = BINANCE_MAP[row.symbol];
        if (!meta) continue;
        const bid = Number(row.bidPrice || row.lastPrice);
        const ask = Number(row.askPrice || row.lastPrice);
        if (!Number.isFinite(bid) || bid <= 0) continue;
        out.push({
          symbol: meta.symbol, bid,
          ask: Number.isFinite(ask) && ask > 0 ? ask : bid,
          change: Number(row.priceChangePercent || 0),
          digits: meta.digits, source: 'binance', updated_at: now
        });
      }
      return out;
    })(),

    (async () => {
      const r = await fetchWithTimeout('https://api.frankfurter.app/latest?from=USD');
      if (!r.ok) return [];
      const fx = await r.json();
      if (!fx || !fx.rates) return [];
      return ratesToQuotes(fx.rates, 'frankfurter', now);
    })(),

    (async () => {
      const r = await fetchWithTimeout('https://open.er-api.com/v6/latest/USD');
      if (!r.ok) return [];
      const fx = await r.json();
      if (!fx || !fx.rates) return [];
      return ratesToQuotes(fx.rates, 'er-api', now);
    })()
  ]);

  // Merge prioritas rendah -> tinggi
  if (cgRes.status === 'fulfilled' && cgRes.value.length) {
    cgRes.value.forEach(q => quoteMap.set(q.symbol, q));
    sources.push('coingecko');
  }
  if (binRes.status === 'fulfilled' && binRes.value.length) {
    binRes.value.forEach(q => quoteMap.set(q.symbol, q));
    sources.push('binance');
  }
  if (erRes.status === 'fulfilled' && erRes.value.length) {
    erRes.value.forEach(q => quoteMap.set(q.symbol, q));
    sources.push('er-api');
  }
  if (frankRes.status === 'fulfilled' && frankRes.value.length) {
    frankRes.value.forEach(q => quoteMap.set(q.symbol, q));
    sources.push('frankfurter');
  }

  const yahooTasks = await Promise.allSettled(
    YAHOO_QUOTES.map(async (item) => {
      if (quoteMap.has(item.symbol) && !['XAUUSD', 'XAGUSD', 'USOIL', 'UKOIL', 'US30', 'NAS100', 'SPX500'].includes(item.symbol)) {
        return null;
      }
      const r = await fetchWithTimeout(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.y)}?interval=1d&range=2d`,
        {},
        4500
      );
      if (!r.ok) return null;
      const data = await r.json();
      const meta = data?.chart?.result?.[0]?.meta;
      const price = Number(meta?.regularMarketPrice);
      const prev = Number(meta?.chartPreviousClose || meta?.previousClose || 0);
      if (!Number.isFinite(price) || price <= 0) return null;
      const change = prev > 0 ? ((price - prev) / prev) * 100 : undefined;
      return {
        symbol: item.symbol, bid: price, ask: price,
        change: change != null ? Number(change.toFixed(2)) : undefined,
        digits: item.digits, source: 'yahoo-finance', updated_at: now
      };
    })
  );
  let yahooUsed = false;
  for (const t of yahooTasks) {
    if (t.status === 'fulfilled' && t.value) {
      quoteMap.set(t.value.symbol, t.value);
      yahooUsed = true;
    }
  }
  if (yahooUsed) sources.push('yahoo-finance');

  const twelveKey = process.env.TWELVE_DATA_API_KEY;
  if (twelveKey) {
    try {
      const query = TWELVE_PAIRS.map(p => p.api).join(',');
      const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(query)}&apikey=${encodeURIComponent(twelveKey)}`;
      const tRes = await fetchWithTimeout(url);
      if (tRes.ok) {
        const data = await tRes.json();
        if (data && data.status !== 'error') {
          for (const p of TWELVE_PAIRS) {
            const row = data[p.api];
            const price = row && (row.close || row.price) ? Number(row.close || row.price) : null;
            if (price && Number.isFinite(price)) {
              const rawChange = row.percent_change;
              const change = rawChange != null && rawChange !== '' && Number.isFinite(Number(rawChange))
                ? Number(rawChange)
                : undefined;
              quoteMap.set(p.symbol, {
                symbol: p.symbol, bid: price, ask: price,
                change,
                digits: p.digits, source: 'twelvedata', updated_at: now
              });
            }
          }
          sources.push('twelvedata');
        }
      }
    } catch (e) {}
  }

  const sbUrl = process.env.SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (sbUrl && sbKey) {
    try {
      const sbRes = await fetchWithTimeout(`${sbUrl}/rest/v1/market_quotes?select=*&order=updated_at.desc&limit=200`, {
        headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` }
      });
      if (sbRes.ok) {
        const rows = await sbRes.json();
        if (Array.isArray(rows) && rows.length > 0) {
          const cutoff = Date.now() - 10 * 60 * 1000;
          let mt5Used = false;
          for (const row of rows) {
            const ts = row.updated_at ? new Date(row.updated_at).getTime() : 0;
            if (ts >= cutoff && row.symbol && Number(row.bid) > 0) {
              quoteMap.set(row.symbol, {
                symbol: row.symbol, bid: Number(row.bid), ask: Number(row.ask || row.bid),
                spread: Number(row.spread || 0), digits: Number(row.digits || 5),
                source: 'mt5', updated_at: row.updated_at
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
