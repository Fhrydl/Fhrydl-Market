// Vercel Serverless Function: /api/live-candles
// Mengambil data OHLCV candlestick real-time untuk halaman Indikator MTF.

const BINANCE_SYMBOLS = new Set([
  'BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'BNBUSD',
  'LTCUSD', 'DOGEUSD', 'ADAUSD', 'DOTUSD', 'AVAXUSD'
]);

const TWELVE_MAP = {
  EURUSD: 'EUR/USD', GBPUSD: 'GBP/USD', USDJPY: 'USD/JPY',
  USDCHF: 'USD/CHF', USDCAD: 'USD/CAD', AUDUSD: 'AUD/USD',
  NZDUSD: 'NZD/USD', EURGBP: 'EUR/GBP', EURJPY: 'EUR/JPY',
  GBPJPY: 'GBP/JPY', XAUUSD: 'XAU/USD', XAGUSD: 'XAG/USD'
};

const TF_TO_BINANCE = { M15: '15m', H1: '1h', H4: '4h', D1: '1d' };
const TF_TO_TWELVE = { M15: '15min', H1: '1h', H4: '4h', D1: '1day' };

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const symbol = String(req.query.symbol || 'BTCUSD').toUpperCase();
  const tf = String(req.query.tf || 'H1').toUpperCase();

  if (BINANCE_SYMBOLS.has(symbol)) {
    try {
      const bSym = symbol.replace(/USD$/, 'USDT');
      const interval = TF_TO_BINANCE[tf] || '1h';
      const url = `https://api.binance.com/api/v3/klines?symbol=${bSym}&interval=${interval}&limit=40`;
      const r = await fetch(url);
      if (r.ok) {
        const rows = await r.json();
        const candles = rows.map(k => ({
          time: k[0],
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4])
        }));
        return res.status(200).json({ ok: true, symbol, tf, source: 'binance', candles });
      }
    } catch (e) {}
  }

  const twelveKey = process.env.TWELVE_DATA_API_KEY;
  const twelveSym = TWELVE_MAP[symbol] || symbol;
  if (twelveKey) {
    try {
      const interval = TF_TO_TWELVE[tf] || '1h';
      const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(twelveSym)}&interval=${interval}&outputsize=40&apikey=${encodeURIComponent(twelveKey)}`;
      const r = await fetch(url);
      if (r.ok) {
        const data = await r.json();
        if (data && Array.isArray(data.values)) {
          const candles = [...data.values].reverse().map(v => ({
            time: new Date(v.datetime).getTime(),
            open: Number(v.open),
            high: Number(v.high),
            low: Number(v.low),
            close: Number(v.close)
          }));
          return res.status(200).json({ ok: true, symbol, tf, source: 'twelvedata', candles });
        }
      }
    } catch (e) {}
  }

  return res.status(200).json({ ok: false, symbol, tf, candles: [], message: 'Data candle historis membutuhkan TWELVE_DATA_API_KEY atau simbol Crypto Binance' });
}
