// Shared market data & technical indicator helpers (tanpa ketergantungan TradingView)

const BINANCE_SYMBOLS = new Set([
  'BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'BNBUSD',
  'LTCUSD', 'DOGEUSD', 'ADAUSD', 'DOTUSD', 'AVAXUSD'
]);

const TWELVE_MAP = {
  EURUSD: 'EUR/USD', GBPUSD: 'GBP/USD', USDJPY: 'USD/JPY',
  USDCHF: 'USD/CHF', USDCAD: 'USD/CAD', AUDUSD: 'AUD/USD',
  NZDUSD: 'NZD/USD', EURGBP: 'EUR/GBP', EURJPY: 'EUR/JPY',
  GBPJPY: 'GBP/JPY', AUDJPY: 'AUD/JPY', EURCHF: 'EUR/CHF',
  USDSGD: 'USD/SGD', XAUUSD: 'XAU/USD', XAGUSD: 'XAG/USD'
};

const YAHOO_MAP = {
  XAUUSD: 'GC=F',
  XAGUSD: 'SI=F',
  XPTUSD: 'PL=F',
  USOIL: 'CL=F',
  UKOIL: 'BZ=F',
  US30: '^DJI',
  NAS100: '^NDX',
  SPX500: '^GSPC',
  GER40: '^GDAXI',
  DE40: '^GDAXI',
  UK100: '^FTSE',
  JP225: '^N225',
  BTCUSD: 'BTC-USD',
  ETHUSD: 'ETH-USD',
  SOLUSD: 'SOL-USD',
  XRPUSD: 'XRP-USD',
  BNBUSD: 'BNB-USD',
  LTCUSD: 'LTC-USD',
  DOGEUSD: 'DOGE-USD',
  ADAUSD: 'ADA-USD',
  DOTUSD: 'DOT-USD',
  AVAXUSD: 'AVAX-USD'
};

const TF_TO_BINANCE = { M15: '15m', H1: '1h', H4: '4h', D1: '1d' };
const TF_TO_TWELVE = { M15: '15min', H1: '1h', H4: '4h', D1: '1day' };
const TF_TO_YAHOO = {
  M15: { interval: '15m', range: '5d' },
  H1:  { interval: '60m', range: '1mo' },
  H4:  { interval: '60m', range: '3mo', aggregate: 4 },
  D1:  { interval: '1d',  range: '6mo' }
};

function fetchWithTimeout(url, options = {}, ms = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function toYahooSymbol(symbol) {
  const s = String(symbol || '').toUpperCase().trim();
  if (YAHOO_MAP[s]) return YAHOO_MAP[s];
  if (/^[A-Z]{6}$/.test(s)) return `${s}=X`;
  return s;
}

// FIX: Sejajarkan agregasi candle H4 ke batas waktu UTC (00:00, 04:00, 08:00, ...)
function aggregateCandles(candles, groupSize) {
  if (!groupSize || groupSize <= 1) return candles;
  const bucketMs = groupSize * 3600 * 1000;
  const buckets = new Map();

  for (const c of candles) {
    const bucketTime = Math.floor(c.time / bucketMs) * bucketMs;
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume || 0
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume || 0;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

export function inferDigits(symbol, price) {
  const s = String(symbol || '').toUpperCase();
  if (s.includes('JPY')) return 3;
  if (s === 'XAUUSD' || s === 'USOIL' || s === 'UKOIL' || s === 'BTCUSD' || s === 'ETHUSD' || s === 'BNBUSD' || s === 'SOLUSD') return 2;
  if (s === 'XAGUSD' || s === 'DOTUSD') return 3;
  if (s === 'XRPUSD' || s === 'DOGEUSD' || s === 'ADAUSD') return 4;
  if (/^[A-Z]{6}$/.test(s)) return 5;
  if (price >= 100) return 2;
  if (price >= 1) return 4;
  return 5;
}

export async function fetchCandles(symbol, tf = 'H1', limit = 120) {
  const cleanSym = String(symbol || 'BTCUSD').toUpperCase().trim();
  const cleanTf = ['M15', 'H1', 'H4', 'D1'].includes(String(tf).toUpperCase())
    ? String(tf).toUpperCase()
    : 'H1';

  // 1. Binance Public API (Crypto real-time, gratis tanpa API key)
  if (BINANCE_SYMBOLS.has(cleanSym)) {
    try {
      const bSym = cleanSym.replace(/USD$/, 'USDT');
      const interval = TF_TO_BINANCE[cleanTf] || '1h';
      const url = `https://api.binance.com/api/v3/klines?symbol=${bSym}&interval=${interval}&limit=${limit}`;
      const r = await fetchWithTimeout(url, {}, 6000);
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows) && rows.length >= 20) {
          const candles = rows.map(k => ({
            time: Number(k[0]),
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5] || 0)
          }));
          return { ok: true, symbol: cleanSym, tf: cleanTf, source: 'binance', candles };
        }
      }
    } catch (e) {}
  }

  // 2. Yahoo Finance Chart API (Forex, Metals, Energy, Indices, Stocks — gratis tanpa API key)
  try {
    const yCfg = TF_TO_YAHOO[cleanTf] || TF_TO_YAHOO.H1;
    const ySym = toYahooSymbol(cleanSym);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?interval=${yCfg.interval}&range=${yCfg.range}`;
    const r = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FhrydlMarket/1.0)',
        Accept: 'application/json'
      }
    }, 6000);
    if (r.ok) {
      const data = await r.json();
      const result = data?.chart?.result?.[0];
      const ts = result?.timestamp;
      const q = result?.indicators?.quote?.[0];
      if (Array.isArray(ts) && q && Array.isArray(q.close)) {
        let candles = [];
        for (let i = 0; i < ts.length; i++) {
          const o = q.open?.[i];
          const h = q.high?.[i];
          const l = q.low?.[i];
          const c = q.close?.[i];
          if ([o, h, l, c].every(v => v != null && Number.isFinite(Number(v)))) {
            candles.push({
              time: Number(ts[i]) * 1000,
              open: Number(o),
              high: Number(h),
              low: Number(l),
              close: Number(c),
              volume: Number(q.volume?.[i] || 0)
            });
          }
        }
        if (yCfg.aggregate) candles = aggregateCandles(candles, yCfg.aggregate);
        if (candles.length > limit) candles = candles.slice(candles.length - limit);
        if (candles.length >= 15) {
          return { ok: true, symbol: cleanSym, tf: cleanTf, source: 'yahoo-finance', candles };
        }
      }
    }
  } catch (e) {}

  // 3. Twelve Data API (opsional jika TWELVE_DATA_API_KEY diset)
  const twelveKey = process.env.TWELVE_DATA_API_KEY;
  const twelveSym = TWELVE_MAP[cleanSym] || cleanSym;
  if (twelveKey) {
    try {
      const interval = TF_TO_TWELVE[cleanTf] || '1h';
      const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(twelveSym)}&interval=${interval}&outputsize=${limit}&apikey=${encodeURIComponent(twelveKey)}`;
      const r = await fetchWithTimeout(url, {}, 6000);
      if (r.ok) {
        const data = await r.json();
        if (data && Array.isArray(data.values) && data.values.length >= 15) {
          const candles = [...data.values].reverse().map(v => ({
            time: new Date(v.datetime).getTime(),
            open: Number(v.open),
            high: Number(v.high),
            low: Number(v.low),
            close: Number(v.close),
            volume: Number(v.volume || 0)
          }));
          return { ok: true, symbol: cleanSym, tf: cleanTf, source: 'twelvedata', candles };
        }
      }
    } catch (e) {}
  }

  return {
    ok: false,
    symbol: cleanSym,
    tf: cleanTf,
    source: 'none',
    candles: [],
    message: `Data candle untuk ${cleanSym} (${cleanTf}) belum tersedia dari Binance/Yahoo/TwelveData.`
  };
}

function calcEMA(values, period) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const ema = [values[0]];
  for (let i = 1; i < values.length; i++) ema.push(values[i] * k + ema[i - 1] * (1 - k));
  return ema;
}

function calcRSI(closes, period = 14) {
  if (closes.length <= period) return 50;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff; else losses -= diff;
  }
  let avgGain = gains / period, avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function calcMACD(closes) {
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const macdLine = closes.map((_, i) => ema12[i] - ema26[i]);
  const signalLine = calcEMA(macdLine, 9);
  const last = macdLine.length - 1;
  const value = macdLine[last] || 0;
  const signal = signalLine[last] || 0;
  const hist = value - signal;
  return { value, signal, hist, trend: hist > 0 ? 'BULLISH' : hist < 0 ? 'BEARISH' : 'NEUTRAL' };
}

function calcBollinger(closes, period = 20, mult = 2) {
  const slice = closes.slice(-Math.min(period, closes.length));
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / slice.length;
  const std = Math.sqrt(variance);
  return { upper: mean + mult * std, middle: mean, lower: mean - mult * std };
}

function calcATR(candles, period = 14) {
  if (candles.length < 2) return 0;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], prevClose = candles[i - 1].close;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)));
  }
  const slice = trs.slice(-Math.min(period, trs.length));
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function calcStoch(candles, period = 14) {
  const slice = candles.slice(-Math.min(period, candles.length));
  const high = Math.max(...slice.map(c => c.high));
  const low = Math.min(...slice.map(c => c.low));
  const close = slice[slice.length - 1].close;
  if (high === low) return 50;
  return ((close - low) / (high - low)) * 100;
}

export function computeIndicators(candles, symbol = '') {
  if (!Array.isArray(candles) || candles.length < 5) return null;
  const closes = candles.map(c => c.close);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2] || last;
  const price = last.close;
  const digits = inferDigits(symbol, price);

  const ema20Arr = calcEMA(closes, 20);
  const ema50Arr = calcEMA(closes, 50);
  const ema20 = ema20Arr[ema20Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const rsi14 = calcRSI(closes, 14);
  const macd = calcMACD(closes);
  const bb = calcBollinger(closes, 20, 2);
  const atr14 = calcATR(candles, 14) || price * 0.005;
  const stoch14 = calcStoch(candles, 14);

  const recent20 = candles.slice(-20);
  const recentHigh = Math.max(...recent20.map(c => c.high));
  const recentLow = Math.min(...recent20.map(c => c.low));
  const pivot = (prev.high + prev.low + prev.close) / 3;
  const r1 = 2 * pivot - prev.low;
  const s1 = 2 * pivot - prev.high;

  const emaTrend = ema20 > ema50 * 1.0005 ? 'UPTREND' : ema20 < ema50 * 0.9995 ? 'DOWNTREND' : 'SIDEWAYS';
  const changePct = prev.close ? ((price - prev.close) / prev.close) * 100 : 0;

  let score = 0;
  if (ema20 > ema50) score += 2; else score -= 2;
  if (price > ema20) score += 1; else score -= 1;
  if (macd.hist > 0) score += 2; else if (macd.hist < 0) score -= 2;
  if (rsi14 < 35) score += 2;
  else if (rsi14 < 48) score += 1;
  else if (rsi14 > 65) score -= 2;
  else if (rsi14 > 52) score -= 1;
  if (stoch14 < 25) score += 1;
  else if (stoch14 > 75) score -= 1;
  if (price < bb.lower) score += 1;
  else if (price > bb.upper) score -= 1;

  let signal = 'WAIT';
  if (score >= 3) signal = 'BUY';
  else if (score <= -3) signal = 'SELL';

  const confidence = Math.min(92, Math.max(48, Math.round(52 + Math.abs(score) * 5)));
  const dir = signal === 'SELL' ? -1 : 1;
  const entry = price;
  const sl = entry - dir * atr14 * 1.5;
  const tp1 = entry + dir * atr14 * 2.0;
  const tp2 = entry + dir * atr14 * 3.2;
  const round = (v) => Number(Number(v).toFixed(digits));

  return {
    digits,
    price: round(price),
    changePct: Number(changePct.toFixed(2)),
    ema20: round(ema20),
    ema50: round(ema50),
    emaTrend,
    rsi14: Number(rsi14.toFixed(1)),
    macd: {
      value: Number(macd.value.toFixed(Math.min(6, digits + 2))),
      signal: Number(macd.signal.toFixed(Math.min(6, digits + 2))),
      hist: Number(macd.hist.toFixed(Math.min(6, digits + 2))),
      trend: macd.trend
    },
    bollinger: { upper: round(bb.upper), middle: round(bb.middle), lower: round(bb.lower) },
    atr14: round(atr14),
    stoch14: Number(stoch14.toFixed(1)),
    pivot: { p: round(pivot), r1: round(r1), s1: round(s1) },
    recentHigh: round(recentHigh),
    recentLow: round(recentLow),
    technicalScore: score,
    consensus: { signal, confidence, entry: round(entry), sl: round(sl), tp1: round(tp1), tp2: round(tp2) },
    ema20Series: candles.map((c, i) => ({ time: c.time, value: round(ema20Arr[i]) })),
    ema50Series: candles.map((c, i) => ({ time: c.time, value: round(ema50Arr[i]) }))
  };
}
