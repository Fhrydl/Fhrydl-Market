// Vercel Serverless Function — Multi-Source Live Economic Calendar
// Sumber: Forex Factory + TradingView + Investing.com + MarketWatch + FXStreet + Yahoo Finance + CNBC
// 0 API key. Cache 15 menit.

let memoryCache = { data: null, sources: [], updatedAt: 0 };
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

const TV_CUR_MAP = {
  US: 'USD', EU: 'EUR', GB: 'GBP', JP: 'JPY',
  AU: 'AUD', CA: 'CAD', CH: 'CHF', NZ: 'NZD'
};

function parseNum(str) {
  if (str === null || str === undefined || str === '' || str === '-') return null;
  const cleaned = String(str).replace(/,/g, '').replace(/[%KMBT]/gi, '').trim();
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function normalizeTitle(t) {
  return String(t || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function titleSimilar(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const wa = new Set(na.split(' ').filter(Boolean));
  const wb = new Set(nb.split(' ').filter(Boolean));
  let hit = 0;
  wa.forEach((w) => { if (wb.has(w)) hit++; });
  return hit >= 2 && hit / Math.max(wa.size, wb.size) >= 0.5;
}

function normalizeImpact(raw) {
  const v = String(raw || '').toLowerCase();
  if (v === '1' || v.includes('high')) return 'HIGH';
  if (v === '0' || v.includes('medium') || v.includes('med')) return 'MED';
  return 'LOW';
}

function computeSignalAndScore(ev) {
  const map = PAIR_MAP[ev.cur] || { pair: ev.cur, inverse: false };
  const a = parseNum(ev.actual);
  const f = parseNum(ev.forecast);
  const p = parseNum(ev.prev);

  let currVal = null;
  let baseVal = null;
  let hasActual = false;

  if (a !== null && f !== null) {
    currVal = a; baseVal = f; hasActual = true;
  } else if (a !== null && p !== null) {
    currVal = a; baseVal = p; hasActual = true;
  } else if (f !== null && p !== null) {
    currVal = f; baseVal = p;
  }

  if (currVal === null || baseVal === null) {
    return { action: 'WAIT', actionPair: map.pair, acc: 0 };
  }

  const diff = currVal - baseVal;
  const denom = Math.max(Math.abs(baseVal), 0.1);
  const relDev = Math.abs(diff) / denom;

  let score = 42;
  if (ev.sourceCount >= 2) score += 16;
  if (hasActual) score += 14;
  if (f !== null && p !== null) score += 6;
  if (ev.impact === 'HIGH') score += 6;
  else if (ev.impact === 'MED') score += 3;
  score += Math.min(14, Math.round(relDev * 25));

  if (diff === 0) {
    return { action: 'WAIT', actionPair: map.pair, acc: Math.min(60, score) };
  }

  const currencyBullish = diff > 0;
  const action = map.inverse
    ? (currencyBullish ? 'SELL' : 'BUY')
    : (currencyBullish ? 'BUY' : 'SELL');

  return {
    action,
    actionPair: map.pair,
    acc: Math.max(40, Math.min(94, score))
  };
}

// ============ SUMBER 1: Forex Factory ============

async function fetchForexFactory() {
  const r = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }
  });
  if (!r.ok) throw new Error(`FF HTTP ${r.status}`);
  const raw = await r.json();
  if (!Array.isArray(raw)) throw new Error('FF JSON invalid');

  const allowed = new Set(Object.keys(PAIR_MAP));
  return raw
    .filter((ev) => allowed.has(String(ev.country || '').toUpperCase()))
    .filter((ev) => String(ev.impact || '').toLowerCase() !== 'holiday')
    .map((ev) => ({
      date: ev.date,
      ts: new Date(ev.date).getTime(),
      cur: String(ev.country || '').toUpperCase(),
      impact: normalizeImpact(ev.impact),
      event: ev.title || 'Economic Event',
      prev: ev.previous || '-',
      forecast: ev.forecast || '-',
      actual: ev.actual || '-',
      sources: ['Forex Factory']
    }))
    .filter((ev) => Number.isFinite(ev.ts));
}

// ============ SUMBER 2: TradingView ============

async function fetchTradingView() {
  const now = new Date();
  const from = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const countries = Object.keys(TV_CUR_MAP).join(',');
  const url = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&countries=${countries}`;

  const r = await fetch(url, {
    headers: {
      Origin: 'https://www.tradingview.com',
      Referer: 'https://www.tradingview.com/',
      'User-Agent': 'Mozilla/5.0',
      Accept: 'application/json'
    }
  });
  if (!r.ok) throw new Error(`TV HTTP ${r.status}`);
  const json = await r.json();
  const raw = json && Array.isArray(json.result) ? json.result : [];

  return raw
    .map((ev) => {
      const cur = TV_CUR_MAP[String(ev.country || '').toUpperCase()] || String(ev.currency || '').toUpperCase();
      if (!PAIR_MAP[cur]) return null;
      const unit = ev.unit || '';
      const fmt = (v) => (v === null || v === undefined || v === '') ? '-' : `${v}${unit}`;
      return {
        date: ev.date,
        ts: new Date(ev.date).getTime(),
        cur,
        impact: normalizeImpact(ev.importance),
        event: ev.title || ev.indicator || 'Economic Event',
        prev: fmt(ev.previous),
        forecast: fmt(ev.forecast),
        actual: fmt(ev.actual),
        sources: ['TradingView']
      };
    })
    .filter((ev) => ev && Number.isFinite(ev.ts));
}

// ============ SUMBER 3-7: RSS generic ============

async function fetchRSS(url, sourceName, impactHint) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; calendar-bot/1.0)',
      Accept: 'application/rss+xml,application/xml,text/xml'
    }
  });
  if (!r.ok) throw new Error(`${sourceName} HTTP ${r.status}`);
  const xml = await r.text();
  const items = [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)];
  const out = [];
  for (const m of items) {
    const block = m[0];
    const title =
      (block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/) || [])[1] ||
      (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const pub =
      (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
    const link =
      (block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
    const ts = new Date(pub).getTime();
    if (!Number.isFinite(ts) || !title) continue;

    const curMatch = title.match(/\b(USD|EUR|GBP|JPY|AUD|CAD|CHF|NZD)\b/);
    const cur = curMatch ? curMatch[1] : null;
    if (!cur || !PAIR_MAP[cur]) continue;

    const isHigh = impactHint
      ? impactHint(title)
      : /fed|ecb|boe|boj|snb|rba|rbnz|boc|rate|inflation|cpi|ppi|nfp|payroll|gdp|pmi|retail|unemployment|fomc/i.test(title);

    out.push({
      date: new Date(ts).toISOString(),
      ts,
      cur,
      impact: isHigh ? 'HIGH' : 'MED',
      event: title.replace(/\s+/g, ' ').trim(),
      prev: '-', forecast: '-', actual: '-',
      sources: [sourceName],
      link
    });
  }
  return out;
}

const fetchInvestingRSS = () => fetchRSS(
  'https://www.investing.com/rss/news_285.rss',
  'Investing.com'
);

const fetchMarketWatchRSS = () => fetchRSS(
  'https://feeds.content.dowjones.io/public/rss/mw_topstories',
  'MarketWatch'
);

const fetchFXStreetRSS = () => fetchRSS(
  'https://www.fxstreet.com/rss/news.xml',
  'FXStreet'
);

const fetchYahooFinanceRSS = () => fetchRSS(
  'https://finance.yahoo.com/news/rssindex',
  'Yahoo Finance'
);

const fetchCNBCRSS = () => fetchRSS(
  'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
  'CNBC'
);

// ============ MERGE ============

function mergeEvents(lists) {
  const merged = [];
  const all = lists.flatMap((l) => l.map((e) => ({ ...e, sources: [...e.sources] })));

  all.forEach((ev) => {
    const match = merged.find(
      (m) => m.cur === ev.cur &&
             Math.abs(m.ts - ev.ts) <= 30 * 60 * 1000 &&
             titleSimilar(m.event, ev.event)
    );
    if (match) {
      ev.sources.forEach((s) => { if (!match.sources.includes(s)) match.sources.push(s); });
      if (match.actual === '-' && ev.actual !== '-') match.actual = ev.actual;
      if (match.forecast === '-' && ev.forecast !== '-') match.forecast = ev.forecast;
      if (match.prev === '-' && ev.prev !== '-') match.prev = ev.prev;
      if (ev.impact === 'HIGH') match.impact = 'HIGH';
    } else {
      merged.push({ ...ev });
    }
  });

  return merged
    .sort((a, b) => a.ts - b.ts)
    .map((ev, idx) => {
      const sourceCount = ev.sources.length;
      const { action, actionPair, acc } = computeSignalAndScore({ ...ev, sourceCount });
      const actualNote = ev.actual !== '-' ? ` (Act: ${ev.actual})` : '';
      return {
        id: `news-${idx}-${ev.cur}`,
        date: ev.date,
        cur: ev.cur,
        impact: ev.impact,
        event: `${ev.event}${actualNote}`,
        prev: ev.prev,
        forecast: ev.forecast,
        actual: ev.actual,
        action,
        actionPair,
        pred: action === 'WAIT' ? 'WAIT' : `${action} ${actionPair}`,
        acc,
        pairs: actionPair,
        source: ev.sources.join(' + '),
        sourceCount,
        link: ev.link || null,
        alert: ev.impact === 'HIGH'
      };
    });
}

// ============ HANDLER ============

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');

  const now = Date.now();
  if (memoryCache.data && now - memoryCache.updatedAt < CACHE_TTL_MS) {
    return res.status(200).json({
      ok: true,
      source: memoryCache.sources.join(' + '),
      cached: true,
      updatedAt: new Date(memoryCache.updatedAt).toISOString(),
      items: memoryCache.data
    });
  }

  const fetchers = [
    ['Forex Factory', fetchForexFactory],
    ['TradingView',   fetchTradingView],
    ['Investing.com', fetchInvestingRSS],
    ['MarketWatch',   fetchMarketWatchRSS],
    ['FXStreet',      fetchFXStreetRSS],
    ['Yahoo Finance', fetchYahooFinanceRSS],
    ['CNBC',          fetchCNBCRSS]
  ];

  const results = await Promise.allSettled(fetchers.map(([, fn]) => fn()));
  const lists = [];
  const activeSources = [];

  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && Array.isArray(r.value) && r.value.length) {
      lists.push(r.value);
      activeSources.push(fetchers[i][0]);
    }
  });

  if (!activeSources.length) {
    if (memoryCache.data) {
      return res.status(200).json({
        ok: true,
        source: `${memoryCache.sources.join(' + ')} (Cache)`,
        cached: true,
        updatedAt: new Date(memoryCache.updatedAt).toISOString(),
        items: memoryCache.data
      });
    }
    return res.status(502).json({
      ok: false,
      error: 'Semua feed kalender ekonomi sedang sibuk'
    });
  }

  const items = mergeEvents(lists);
  memoryCache = { data: items, sources: activeSources, updatedAt: now };

  return res.status(200).json({
    ok: true,
    source: activeSources.join(' + '),
    cached: false,
    updatedAt: new Date(now).toISOString(),
    items
  });
}
