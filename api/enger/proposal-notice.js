// Incoming Webhook is already bound to #enger_sales. Never use the company-wide webhook.
import { createHmac, timingSafeEqual } from 'node:crypto';

const tenant = '4c19bc4d-ad43-4e6a-9d93-9e6091d0dbac';
const company = '27cb6934-570c-494e-b10d-64795fc1f25f';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export default async function handler(req, res) {
  const reply = (status, receipt) => res.status(status).json({ receipt });
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.ENGER_EIGHT_PROPOSAL_KEY;
  if (process.env.VERCEL_ENV !== 'production' || !/^[a-f0-9]{64}$/.test(secret || ''))
    return reply(503, 'disabled');

  const hook = (process.env.SALES_SLACK_WEBHOOK_URL || '').trim();
  if (!/^https:\/\/hooks\.slack\.com\/services\/TA778EJ4Q\/[A-Z0-9]+\/[a-zA-Z0-9_-]+$/.test(hook))
    return reply(503, 'disabled');

  if (req.method === 'GET') return reply(200, 'ready');
  if (req.method !== 'POST') return reply(405, 'method');
  const { id, issued, tenant: toTenant, company: toCompany } = req.body || {};
  const signature = req.headers['x-enger-signature'];
  if (toTenant !== tenant || toCompany !== company ||
      typeof id !== 'string' || !uuid.test(id) ||
      !Number.isSafeInteger(issued) || Math.abs(Date.now() - issued) > 60000 ||
      typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature))
    return reply(403, 'invalid');
  const expected = createHmac('sha256', secret)
    .update(['enger-proposal-v1', issued, tenant, company, id].join(':')).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return reply(403, 'invalid');

  const url = 'https://enger.jp/business/exchange?companyId=' + company + '&proposal=' + id;
  try {
    const sent = await fetch(hook, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        text: '【ENGER ビジネス】エイト宛てに新しい提案が届きました。\n<' + url + '|ログインして提案を確認する>',
        unfurl_links: false, unfurl_media: false
      })
    });
    if (sent.status === 429) return reply(429, 'rate_limited');
    if (sent.ok && (await sent.text()).trim() === 'ok') return reply(200, 'accepted');
  } catch {
    // Slack may already have accepted this message. Do not retry blindly.
  }
  return reply(502, 'uncertain');
}
