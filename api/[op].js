// Vercel serverless function: every /api/<op> request lands here.
import { handle } from '../lib/router.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false, error: { code: 'METHOD', message: 'GET uniquement.' } }); return; }
  const { op, ...query } = req.query || {};
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const out = await handle(String(op || ''), query, process.env, ip);
  res.setHeader('Cache-Control', 'no-store');
  res.status(out.status).json(out.body);
}
