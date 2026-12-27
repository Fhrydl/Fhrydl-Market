// Vercel Serverless Function — Kalender Ekonomi Real-Time (Forex Factory)
// Cache 15 menit untuk menghindari rate-limit (HTTP 429)

let memoryCache = { data: null, updatedAt: 0 };
const CACHE_TTL_MS = 15 * 60 * 1000;

const PAIR_MAP = {
  USD: { pair: 'XAUUSD', inverse: true },
  EUR: { pair: 'EURUSD', inverse: false },
  GBP: { pair: 'GBPUSD', inverse: false },
  JPY: { pair: 'USDJPY', inverse: true },
  AUD: { pair: 'AUDUSD', inverse: false },
  CAD: { pair: 'USDCAD', inverse: true },
  CHF: { pair: 'USDCHF', inverse: true },
  NZD: { pair: 'NZDUSD', inverse: false }
};

function parseNum(str) {
  if (!str) return null;
  const cleaned = String(str).replace(/,/g, '').replace(/[%KMBT]/gi, '').trim();
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function estimateAction(cur, forecast, previous) {
  const map = PAIR_MAP[cur] || { pair: cur, inverse: false };
  const f = parseNum(forecast);
  const p = parseNum(previous);
  if (f === null || p === null || f === p) {
    return { action: 'WAIT', actionPair: map.pair };
  }
  const currencyBullish = f > p;
  const action = map.inverse
    ? (currencyBullish ? 'SELL' : 'BUY')
    : (currencyBullish ? 'BUY' : 'SELL');
  return { action, actionPair: map.pair };
}

function normalizeImpact(raw) {
  const v = String(raw || '').toLowerCase();
  if (v.includes('high')) return 'HIGH';
  if (v.includes('medium') || v.includes('med')) return 'MED';
  return 'LOW';
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');

  const now = Date.now();
  if (memoryCache.data && now - memoryCache.updatedAt < CACHE_TTL_MS) {
    return res.status(200).json({
      ok: true,
      source: 'Forex Factory (Live)',
      cached: true,
      updatedAt: new Date(memoryCache.updatedAt).toISOString(),
      items: memoryCache.data
    });
  }

  try {
    const r = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Accept: 'application/json'
      }
    });

    if (!r.ok) {
      throw new Error(`HTTP ${r.status}`);
    }

    const raw = await r.json();
    if (!Array.isArray(raw)) {
      throw new Error('Format JSON tidak valid');
    }

    const allowedCurs = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD']);
    const items = raw
      .filter((ev) => allowedCurs.has(String(ev.country || '').toUpperCase()))
      .filter((ev) => String(ev.impact || '').toLowerCase() !== 'holiday')
      .map((ev, idx) => {
        const cur = String(ev.country || '').toUpperCase();
        const impact = normalizeImpact(ev.impact);
        const forecast = ev.forecast || '-';
        const prev = ev.previous || '-';
        const { action, actionPair } = estimateAction(cur, forecast, prev);
        return {
          id: `ff-${idx}-${cur}`,
          date: ev.date,
          cur,
          impact,
          event: ev.title || 'Economic Event',
          prev,
          forecast,
          action,
          actionPair,
          pred: action === 'WAIT' ? 'WAIT' : `${action} ${actionPair}`,
          acc: impact === 'HIGH' ? 82 : impact === 'MED' ? 75 : 68,
          pairs: actionPair,
          source: 'Forex Factory',
          alert: impact === 'HIGH'
        };
      });

    memoryCache = { data: items, updatedAt: now };

    return res.status(200).json({
      ok: true,
      source: 'Forex Factory (Live)',
      cached: false,
      updatedAt: new Date(now).toISOString(),
      items
    });
  } catch (err) {
    if (memoryCache.data) {
      return res.status(200).json({
        ok: true,
        source: 'Forex Factory (Cache)',
        cached: true,
        updatedAt: new Date(memoryCache.updatedAt).toISOString(),
        items: memoryCache.data
      });
    }
    return res.status(502).json({
      ok: false,
      error: err.message || 'Gagal mengambil data kalender ekonomi'
    });
  }
}
