// Vercel Serverless Function: /api/live-candles
// Mengambil data OHLCV real-time dari Binance / Yahoo Finance / Twelve Data + indikator teknikal.
// Tidak menggunakan TradingView.

import { fetchCandles, computeIndicators } from './_lib/market.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const symbol = String(req.query.symbol || 'BTCUSD').toUpperCase();
  const tf = String(req.query.tf || 'H1').toUpperCase();
  const limit = Math.min(200, Math.max(30, Number(req.query.limit || 120)));

  const result = await fetchCandles(symbol, tf, limit);
  if (!result.ok) {
    return res.status(200).json(result);
  }

  const indicators = computeIndicators(result.candles, result.symbol);
  return res.status(200).json({
    ok: true,
    symbol: result.symbol,
    tf: result.tf,
    source: result.source,
    candles: result.candles,
    indicators
  });
}
