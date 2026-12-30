// Vercel Serverless Function: /api/ai-signal
// Menghasilkan sinyal trading berbasis AI GRATIS (Groq / Google Gemini / OpenRouter :free)
// dengan fallback otomatis ke konsensus indikator teknikal lokal jika API key belum diset.

import { fetchCandles, computeIndicators } from './_lib/market.js';

const CACHE_TTL_MS = 2 * 60 * 1000;
const signalCache = new Map();

function fetchWithTimeout(url, options = {}, ms = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function buildPrompt(symbol, tf, ind) {
  return [
    `Kamu adalah analis teknikal Forex/Crypto/CFD yang objektif dan ringkas.`,
    `Analisa data pasar real-time berikut untuk ${symbol} timeframe ${tf}:`,
    `- Harga terakhir: ${ind.price} (Perubahan bar terakhir: ${ind.changePct}%)`,
    `- EMA20: ${ind.ema20}, EMA50: ${ind.ema50} (${ind.emaTrend})`,
    `- RSI(14): ${ind.rsi14}`,
    `- MACD(12,26,9): value=${ind.macd.value}, signal=${ind.macd.signal}, hist=${ind.macd.hist} (${ind.macd.trend})`,
    `- Stochastic(14): ${ind.stoch14}`,
    `- Bollinger Bands(20,2): upper=${ind.bollinger.upper}, mid=${ind.bollinger.middle}, lower=${ind.bollinger.lower}`,
    `- ATR(14): ${ind.atr14}`,
    `- Pivot: P=${ind.pivot.p}, R1=${ind.pivot.r1}, S1=${ind.pivot.s1}`,
    `- Range 20 candle: low=${ind.recentLow}, high=${ind.recentHigh}`,
    `- Konsensus awal (referensi): ${ind.consensus.signal} (${ind.consensus.confidence}%), SL=${ind.consensus.sl}, TP1=${ind.consensus.tp1}, TP2=${ind.consensus.tp2}`,
    ``,
    `Balas HANYA dalam format JSON valid tanpa markdown dengan struktur tepat:`,
    `{"signal":"BUY|SELL|WAIT","confidence":0-100,"entry":number,"sl":number,"tp1":number,"tp2":number,"summary":"alasan singkat 1-2 kalimat bahasa Indonesia"}`
  ].join('\n');
}

function parseAiJson(rawText, fallback) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const obj = JSON.parse(match[0]);
    const sig = String(obj.signal || '').toUpperCase();
    const signal = ['BUY', 'SELL', 'WAIT'].includes(sig) ? sig : fallback.signal;
    const conf = Number(obj.confidence);
    const numOr = (v, fb) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fb);
    return {
      signal,
      confidence: Number.isFinite(conf) ? Math.max(0, Math.min(100, Math.round(conf))) : fallback.confidence,
      entry: numOr(obj.entry, fallback.entry),
      sl: numOr(obj.sl, fallback.sl),
      tp1: numOr(obj.tp1, fallback.tp1),
      tp2: numOr(obj.tp2, fallback.tp2),
      summary: String(obj.summary || '').trim().slice(0, 320) || fallback.summary
    };
  } catch (e) {
    return null;
  }
}

async function callGroq(prompt) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null;
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const r = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 240,
      messages: [
        { role: 'system', content: 'Output JSON only.' },
        { role: 'user', content: prompt }
      ]
    })
  }, 10000);
  if (!r.ok) return null;
  const data = await r.json();
  const text = data?.choices?.[0]?.message?.content;
  return text ? { provider: 'groq', label: 'Groq Free', model, text } : null;
}

async function callGemini(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const r = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 250, responseMimeType: 'application/json' }
    })
  }, 12000);
  if (!r.ok) return null;
  const data = await r.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return text ? { provider: 'gemini', label: 'Gemini Free', model, text } : null;
}

async function callOpenRouter(prompt) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return null;
  const model = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
  const r = await fetchWithTimeout('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.SITE_URL || 'https://fhrydl-market.vercel.app',
      'X-Title': 'Fhrydl Market'
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 240,
      messages: [
        { role: 'system', content: 'Output JSON only.' },
        { role: 'user', content: prompt }
      ]
    })
  }, 12000);
  if (!r.ok) return null;
  const data = await r.json();
  const text = data?.choices?.[0]?.message?.content;
  return text ? { provider: 'openrouter', label: 'OpenRouter Free', model, text } : null;
}

function buildFallbackSummary(symbol, tf, ind) {
  const sig = ind.consensus.signal;
  if (sig === 'BUY') return `${symbol} (${tf}) cenderung bullish: EMA20 (${ind.ema20}) & EMA50 (${ind.ema50}) menunjukkan ${ind.emaTrend}, RSI(14) ${ind.rsi14}, MACD ${ind.macd.trend}.`;
  if (sig === 'SELL') return `${symbol} (${tf}) cenderung bearish: EMA20 (${ind.ema20}) vs EMA50 (${ind.ema50}) (${ind.emaTrend}), RSI(14) ${ind.rsi14}, MACD ${ind.macd.trend}.`;
  return `${symbol} (${tf}) masih netral/sideways: tunggu konfirmasi breakout di sekitar S1 (${ind.pivot.s1}) atau R1 (${ind.pivot.r1}). RSI(14) ${ind.rsi14}, MACD ${ind.macd.trend}.`;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const symbol = String(req.query.symbol || 'BTCUSD').toUpperCase().trim();
  const tf = String(req.query.tf || 'H1').toUpperCase().trim();
  const force = req.query.force === '1';
  const cacheKey = `${symbol}_${tf}`;

  if (!force) {
    const cached = signalCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return res.status(200).json({ ...cached.payload, cached: true });
    }
  }

  const candleRes = await fetchCandles(symbol, tf, 120);
  if (!candleRes.ok) {
    return res.status(200).json({ ok: false, symbol, tf, error: candleRes.message || 'Data harga belum tersedia untuk analisa AI.' });
  }

  const ind = computeIndicators(candleRes.candles, symbol);
  if (!ind) {
    return res.status(200).json({ ok: false, symbol, tf, error: 'Candle tidak cukup untuk menghitung indikator.' });
  }

  const fallback = { ...ind.consensus, summary: buildFallbackSummary(symbol, tf, ind) };
  const prompt = buildPrompt(symbol, tf, ind);
  const preferred = String(process.env.AI_PROVIDER || '').toLowerCase();

  const providerMap = {
    groq: () => callGroq(prompt),
    gemini: () => callGemini(prompt),
    openrouter: () => callOpenRouter(prompt)
  };
  const order = preferred && providerMap[preferred]
    ? [preferred, ...Object.keys(providerMap).filter(k => k !== preferred)]
    : ['groq', 'gemini', 'openrouter'];

  let aiResult = null, parsed = null;
  for (const name of order) {
    try {
      const resp = await providerMap[name]();
      if (resp) {
        const candidate = parseAiJson(resp.text, fallback);
        if (candidate) { aiResult = resp; parsed = candidate; break; }
      }
    } catch (e) {}
  }

  const finalSig = parsed || fallback;
  const publicIndicators = { ...ind };
  delete publicIndicators.ema20Series;
  delete publicIndicators.ema50Series;

  const payload = {
    ok: true,
    symbol: candleRes.symbol,
    tf: candleRes.tf,
    source: candleRes.source,
    aiProvider: aiResult ? aiResult.provider : 'technical-fallback',
    aiLabel: aiResult ? aiResult.label : 'Konsensus Teknikal (Gratis)',
    aiModel: aiResult ? aiResult.model : 'RSI+EMA+MACD+BB+Stoch',
    digits: ind.digits,
    price: ind.price,
    changePct: ind.changePct,
    signal: finalSig.signal,
    confidence: finalSig.confidence,
    entry: Number(Number(finalSig.entry).toFixed(ind.digits)),
    sl: Number(Number(finalSig.sl).toFixed(ind.digits)),
    tp1: Number(Number(finalSig.tp1).toFixed(ind.digits)),
    tp2: Number(Number(finalSig.tp2).toFixed(ind.digits)),
    summary: finalSig.summary,
    indicators: publicIndicators,
    updatedAt: new Date().toISOString()
  };

  signalCache.set(cacheKey, { ts: Date.now(), payload });
  return res.status(200).json(payload);
}
