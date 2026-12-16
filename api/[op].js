// Vercel serverless function: every /api/<op> request lands here.
import { handle } from '../lib/router.js';

export default async function handler(req, res) {
  const { op, ...query } = req.query || {};
  if (req.method !== 'GET' && !(req.method === 'POST' && op === 'hook')) { res.status(405).json({ ok: false, error: { code: 'METHOD', message: 'GET uniquement.' } }); return; }
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const ctx = { method: req.method, headers: req.headers || {}, body: req.body, host: String(req.headers['x-forwarded-host'] || req.headers.host || '') };
  const out = await handle(String(op || ''), query, process.env, ip, ctx);
  res.setHeader('Cache-Control', 'no-store');
  res.status(out.status).json(out.body);
}
