// Vercel Serverless Function — AI-Curated Multi-Source Live Economic News
// AI memilih sumber terbaik dari feed live (Forex Factory, Google News, Investing.com,
// MarketWatch, FXStreet, Yahoo Finance, CNBC) atau mencari via Gemini Grounding jika feed sibuk.

let memoryCache = { data: null, sources: [], selectedSources: [], aiLabel: '', updatedAt: 0 };
const CACHE_TTL_MS = 10 * 60 * 1000;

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

function detectCurrency(title) {
  const t = String(title || '').toUpperCase();
  if (/\b(USD|FED|FOMC|POWELL|NFP|PAYROLL|CPI|US |DOLLAR|TREASURY|GOLD|XAU)\b/.test(t)) return 'USD';
  if (/\b(EUR|ECB|LAGARDE|EUROZONE|GERMAN|EURUSD)\b/.test(t)) return 'EUR';
  if (/\b(GBP|BOE|BAILEY|UK |STERLING|POUND|GBPUSD)\b/.test(t)) return 'GBP';
  if (/\b(JPY|BOJ|UEDA|JAPAN|YEN|USDJPY)\b/.test(t)) return 'JPY';
  if (/\b(AUD|RBA|AUSTRALIA|AUSSIE|AUDUSD)\b/.test(t)) return 'AUD';
  if (/\b(CAD|BOC|CANADA|LOONIE|USDCAD)\b/.test(t)) return 'CAD';
  if (/\b(CHF|SNB|SWISS|FRANC|USDCHF)\b/.test(t)) return 'CHF';
  if (/\b(NZD|RBNZ|NEW ZEALAND|KIWI|NZDUSD)\b/.test(t)) return 'NZD';
  return 'USD';
}

function computeSignalAndScore(ev) {
  const map = PAIR_MAP[ev.cur] || { pair: ev.cur, inverse: false };
  const a = parseNum(ev.actual);
  const f = parseNum(ev.forecast);
  const p = parseNum(ev.prev);

  let currVal = null;
  let baseVal = null;
  let hasActual = false;

  if (a !== null && f !== null) { currVal = a; baseVal = f; hasActual = true; }
  else if (a !== null && p !== null) { currVal = a; baseVal = p; hasActual = true; }
  else if (f !== null && p !== null) { currVal = f; baseVal = p; }

  if (currVal === null || baseVal === null) {
    return { action: 'WAIT', actionPair: map.pair, acc: ev.impact === 'HIGH' ? 68 : ev.impact === 'MED' ? 58 : 50 };
  }

  const diff = currVal - baseVal;
  const denom = Math.max(Math.abs(baseVal), 0.1);
  const relDev = Math.abs(diff) / denom;

  let score = 45;
  if (ev.sourceCount >= 2) score += 14;
  if (hasActual) score += 14;
  if (f !== null && p !== null) score += 6;
  if (ev.impact === 'HIGH') score += 6;
  else if (ev.impact === 'MED') score += 3;
  score += Math.min(12, Math.round(relDev * 25));

  if (diff === 0) return { action: 'WAIT', actionPair: map.pair, acc: Math.min(60, score) };

  const currencyBullish = diff > 0;
  const action = map.inverse ? (currencyBullish ? 'SELL' : 'BUY') : (currencyBullish ? 'BUY' : 'SELL');
  return { action, actionPair: map.pair, acc: Math.max(45, Math.min(94, score)) };
}

function fetchWithTimeout(url, options = {}, ms = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

// ============ SUMBER 1: Forex Factory ============
async function fetchForexFactory() {
  const r = await fetchWithTimeout('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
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

// ============ SUMBER 2-7: RSS ============
async function fetchRSS(url, sourceName, impactHint = 'MED') {
  const r = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; FhrydlMarket/1.0)',
      Accept: 'application/rss+xml,application/xml,text/xml'
    }
  });
  if (!r.ok) throw new Error(`${sourceName} HTTP ${r.status}`);
  const xml = await r.text();
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  return blocks.slice(0, 12).map((b) => {
    const title = decodeXml((b.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const pubDate = decodeXml((b.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const link = decodeXml((b.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const ts = pubDate ? new Date(pubDate).getTime() : Date.now();
    if (!title || !Number.isFinite(ts)) return null;
    const isHigh = /fed|fomc|cpi|nfp|payroll|rate|inflation|ecb|boj|boe|gold|xau|powell|recession|war|tariff/i.test(title);
    return {
      date: new Date(ts).toISOString(),
      ts,
      cur: detectCurrency(title),
      impact: isHigh ? 'HIGH' : impactHint,
      event: title,
      prev: '-',
      forecast: '-',
      actual: '-',
      link: link || null,
      sources: [sourceName]
    };
  }).filter(Boolean);
}

const fetchGoogleNewsRSS = () => fetchRSS(
  'https://news.google.com/rss/search?q=forex+OR+gold+XAUUSD+OR+FOMC+OR+CPI+when:2d&hl=en-US&gl=US&ceid=US:en',
  'Google News',
  'MED'
);
const fetchInvestingRSS = () => fetchRSS('https://www.investing.com/rss/news_1.rss', 'Investing.com', 'MED');
const fetchMarketWatchRSS = () => fetchRSS('https://feeds.content.dowjones.io/public/rss/mw_realtimeheadlines', 'MarketWatch', 'MED');
const fetchFXStreetRSS = () => fetchRSS('https://www.fxstreet.com/rss/news', 'FXStreet', 'MED');
const fetchYahooFinanceRSS = () => fetchRSS('https://finance.yahoo.com/news/rssindex', 'Yahoo Finance', 'LOW');
const fetchCNBCRSS = () => fetchRSS('https://www.cnbc.com/id/100003114/device/rss/rss.html', 'CNBC', 'MED');

function mergeEvents(lists) {
  const flat = lists.flat();
  const merged = [];
  flat.forEach((ev) => {
    const match = merged.find((m) =>
      m.cur === ev.cur &&
      Math.abs(m.ts - ev.ts) < 6 * 3600 * 1000 &&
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

// ============ AI CURATOR (Groq / Gemini / OpenRouter :free) ============

function parseJsonSafe(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch (e) { return null; }
}

async function callFreeAi(prompt, useGoogleSearch = false) {
  const preferred = String(process.env.AI_PROVIDER || '').toLowerCase();
  const providers = {
    groq: async () => {
      if (useGoogleSearch || !process.env.GROQ_API_KEY) return null;
      const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
      const r = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.15,
          max_tokens: 1200,
          messages: [
            { role: 'system', content: 'Output valid JSON only.' },
            { role: 'user', content: prompt }
          ]
        })
      }, 10000);
      if (!r.ok) return null;
      const d = await r.json();
      const text = d?.choices?.[0]?.message?.content;
      return text ? { provider: 'groq', label: 'Groq AI', model, text } : null;
    },
    gemini: async () => {
      if (!process.env.GEMINI_API_KEY) return null;
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
      const body = {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.15, maxOutputTokens: 1400 }
      };
      if (useGoogleSearch) body.tools = [{ google_search: {} }];
      else body.generationConfig.responseMimeType = 'application/json';
      const r = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }, 12000);
      if (!r.ok) return null;
      const d = await r.json();
      const text = d?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('\n');
      return text ? { provider: 'gemini', label: useGoogleSearch ? 'Gemini Search' : 'Gemini AI', model, text } : null;
    },
    openrouter: async () => {
      if (useGoogleSearch || !process.env.OPENROUTER_API_KEY) return null;
      const model = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
      const r = await fetchWithTimeout('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.SITE_URL || 'https://fhrydl-market.vercel.app',
          'X-Title': 'Fhrydl Market'
        },
        body: JSON.stringify({
          model,
          temperature: 0.15,
          max_tokens: 1200,
          messages: [
            { role: 'system', content: 'Output valid JSON only.' },
            { role: 'user', content: prompt }
          ]
        })
      }, 12000);
      if (!r.ok) return null;
      const d = await r.json();
      const text = d?.choices?.[0]?.message?.content;
      return text ? { provider: 'openrouter', label: 'OpenRouter AI', model, text } : null;
    }
  };

  const order = preferred && providers[preferred]
    ? [preferred, ...Object.keys(providers).filter(k => k !== preferred)]
    : ['gemini', 'groq', 'openrouter'];

  for (const name of order) {
    try {
      const resp = await providers[name]();
      if (resp) return resp;
    } catch (e) {}
  }
  return null;
}

async function curateWithAI(mergedItems, activeSources, failedSources) {
  // Ambil maksimal 25 item kandidat paling relevan agar hemat token free tier
  const candidates = mergedItems.slice(0, 25).map((it) => ({
    id: it.id,
    cur: it.cur,
    impact: it.impact,
    event: it.event,
    prev: it.prev,
    forecast: it.forecast,
    actual: it.actual,
    source: it.source
  }));

  const prompt = [
    `Kamu adalah editor berita & analis fundamental Forex/Gold/Crypto.`,
    `Sumber feed live yang berhasil diakses: ${activeSources.join(', ')}.`,
    failedSources.length ? `Sumber feed yang gagal/sibuk: ${failedSources.join(', ')}.` : '',
    `Daftar berita kandidat (JSON):`,
    JSON.stringify(candidates),
    ``,
    `Tugasmu:`,
    `1. Pilih sumber paling kredibel & relevan dari daftar sumber yang aktif (masukkan ke "selectedSources").`,
    `2. Pilih maksimal 15 berita paling penting/penggerak pasar (buang duplikat & berita kurang relevan).`,
    `3. Untuk tiap item terpilih, tentukan impact (HIGH|MED|LOW), cur (USD|EUR|GBP|JPY|AUD|CAD|CHF|NZD), action (BUY|SELL|WAIT), actionPair (mis. XAUUSD, EURUSD, USDJPY), dan acc (50-90).`,
    `Balas HANYA JSON valid:`,
    `{"selectedSources":["..."],"items":[{"id":"...","cur":"USD","impact":"HIGH","action":"BUY|SELL|WAIT","actionPair":"XAUUSD","acc":75}]}`
  ].filter(Boolean).join('\n');

  const aiResp = await callFreeAi(prompt, false);
  if (!aiResp) return null;
  const parsed = parseJsonSafe(aiResp.text);
  if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return null;

  const byId = new Map(mergedItems.map((it) => [it.id, it]));
  const curated = [];
  for (const row of parsed.items) {
    const base = byId.get(row.id);
    if (!base) continue;
    const act = ['BUY', 'SELL', 'WAIT'].includes(String(row.action || '').toUpperCase())
      ? String(row.action).toUpperCase()
      : base.action;
    const imp = ['HIGH', 'MED', 'LOW'].includes(String(row.impact || '').toUpperCase())
      ? String(row.impact).toUpperCase()
      : base.impact;
    const cur = PAIR_MAP[String(row.cur || '').toUpperCase()] ? String(row.cur).toUpperCase() : base.cur;
    const actionPair = String(row.actionPair || base.actionPair || 'XAUUSD').toUpperCase();
    const acc = Number.isFinite(Number(row.acc)) ? Math.max(40, Math.min(95, Math.round(Number(row.acc)))) : base.acc;
    curated.push({
      ...base,
      cur,
      impact: imp,
      action: act,
      actionPair,
      pred: act === 'WAIT' ? 'WAIT' : `${act} ${actionPair}`,
      acc,
      alert: imp === 'HIGH'
    });
  }

  if (!curated.length) return null;
  return {
    items: curated,
    selectedSources: Array.isArray(parsed.selectedSources) && parsed.selectedSources.length
      ? parsed.selectedSources
      : activeSources,
    aiLabel: aiResp.label,
    aiProvider: aiResp.provider
  };
}

async function fallbackGeminiWebSearch() {
  const today = new Date().toISOString().slice(0, 10);
  const prompt = [
    `Tanggal hari ini: ${today}.`,
    `Cari berita ekonomi & kalender Forex/Gold/USD terbaru minggu ini dari sumber kredibel.`,
    `Kembalikan HANYA JSON valid tanpa markdown:`,
    `{"selectedSources":["..."],"items":[{"date":"ISO8601","cur":"USD","impact":"HIGH|MED|LOW","event":"judul berita","prev":"-","forecast":"-","actual":"-","action":"BUY|SELL|WAIT","actionPair":"XAUUSD","acc":70,"source":"nama sumber"}]}`
  ].join('\n');

  const aiResp = await callFreeAi(prompt, true);
  if (!aiResp) return null;
  const parsed = parseJsonSafe(aiResp.text);
  if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return null;

  const items = parsed.items.slice(0, 12).map((ev, i) => {
    const cur = PAIR_MAP[String(ev.cur || '').toUpperCase()] ? String(ev.cur).toUpperCase() : 'USD';
    const act = ['BUY', 'SELL', 'WAIT'].includes(String(ev.action || '').toUpperCase()) ? String(ev.action).toUpperCase() : 'WAIT';
    const imp = ['HIGH', 'MED', 'LOW'].includes(String(ev.impact || '').toUpperCase()) ? String(ev.impact).toUpperCase() : 'MED';
    const actionPair = String(ev.actionPair || PAIR_MAP[cur].pair).toUpperCase();
    return {
      id: `ai-web-${i}-${cur}`,
      date: ev.date || new Date().toISOString(),
      cur,
      impact: imp,
      event: String(ev.event || 'Berita Pasar').trim(),
      prev: String(ev.prev || '-'),
      forecast: String(ev.forecast || '-'),
      actual: String(ev.actual || '-'),
      action: act,
      actionPair,
      pred: act === 'WAIT' ? 'WAIT' : `${act} ${actionPair}`,
      acc: Number.isFinite(Number(ev.acc)) ? Math.max(40, Math.min(95, Math.round(Number(ev.acc)))) : 65,
      pairs: actionPair,
      source: String(ev.source || 'AI Web Search'),
      sourceCount: 1,
      link: null,
      alert: imp === 'HIGH'
    };
  });

  return {
    items,
    selectedSources: Array.isArray(parsed.selectedSources) && parsed.selectedSources.length ? parsed.selectedSources : ['Google Search (AI)'],
    aiLabel: aiResp.label,
    aiProvider: aiResp.provider
  };
}

// ============ HANDLER ============
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=1800');

  const force = req.query && req.query.force === '1';
  const now = Date.now();
  if (!force && memoryCache.data && now - memoryCache.updatedAt < CACHE_TTL_MS) {
    return res.status(200).json({
      ok: true,
      source: (memoryCache.selectedSources || memoryCache.sources).join(' + '),
      selectedSources: memoryCache.selectedSources || memoryCache.sources,
      aiLabel: memoryCache.aiLabel || 'Auto',
      cached: true,
      updatedAt: new Date(memoryCache.updatedAt).toISOString(),
      items: memoryCache.data
    });
  }

  const fetchers = [
    ['Forex Factory', fetchForexFactory],
    ['Google News',   fetchGoogleNewsRSS],
    ['Investing.com', fetchInvestingRSS],
    ['MarketWatch',   fetchMarketWatchRSS],
    ['FXStreet',      fetchFXStreetRSS],
    ['Yahoo Finance', fetchYahooFinanceRSS],
    ['CNBC',          fetchCNBCRSS]
  ];

  const results = await Promise.allSettled(fetchers.map(([, fn]) => fn()));
  const lists = [];
  const activeSources = [];
  const failedSources = [];

  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && Array.isArray(r.value) && r.value.length) {
      lists.push(r.value);
      activeSources.push(fetchers[i][0]);
    } else {
      failedSources.push(fetchers[i][0]);
    }
  });

  // Jika semua RSS/JSON feed gagal, biarkan Gemini Search mengambil berita langsung dari web
  if (!activeSources.length) {
    const webAi = await fallbackGeminiWebSearch();
    if (webAi) {
      memoryCache = {
        data: webAi.items,
        sources: webAi.selectedSources,
        selectedSources: webAi.selectedSources,
        aiLabel: webAi.aiLabel,
        updatedAt: now
      };
      return res.status(200).json({
        ok: true,
        source: webAi.selectedSources.join(' + '),
        selectedSources: webAi.selectedSources,
        activeSources: [],
        failedSources,
        aiProvider: webAi.aiProvider,
        aiLabel: webAi.aiLabel,
        cached: false,
        updatedAt: new Date(now).toISOString(),
        items: webAi.items
      });
    }

    if (memoryCache.data) {
      return res.status(200).json({
        ok: true,
        source: `${(memoryCache.selectedSources || memoryCache.sources).join(' + ')} (Cache)`,
        cached: true,
        updatedAt: new Date(memoryCache.updatedAt).toISOString(),
        items: memoryCache.data
      });
    }
    return res.status(502).json({
      ok: false,
      error: 'Semua feed berita sedang sibuk dan GEMINI_API_KEY (search) belum diset'
    });
  }

  const merged = mergeEvents(lists);
  const aiCurated = await curateWithAI(merged, activeSources, failedSources);
  const finalItems = aiCurated ? aiCurated.items : merged;
  const selectedSources = aiCurated ? aiCurated.selectedSources : activeSources;
  const aiLabel = aiCurated ? aiCurated.aiLabel : 'Auto Multi-Feed (tanpa AI key)';

  memoryCache = {
    data: finalItems,
    sources: activeSources,
    selectedSources,
    aiLabel,
    updatedAt: now
  };

  return res.status(200).json({
    ok: true,
    source: selectedSources.join(' + '),
    selectedSources,
    activeSources,
    failedSources,
    aiProvider: aiCurated ? aiCurated.aiProvider : 'auto-merge',
    aiLabel,
    cached: false,
    updatedAt: new Date(now).toISOString(),
    items: finalItems
  });
}
