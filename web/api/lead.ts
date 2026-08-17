import type { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * Lead capture relay. Public, unauthenticated, hit directly from the DETAILS
 * screen — so it rate-limits and honeypots itself rather than trusting the
 * client.
 *
 * Appends to a Google Sheet via an Apps Script Web App deployment (the
 * "operator can open mid-event" datastore from the spec) rather than talking
 * to the Sheets API directly, which would need OAuth/service-account
 * credentials this single public endpoint has no good place to hold.
 *
 * Setup: create an Apps Script bound to the target Sheet with a doPost(e)
 * that JSON.parses e.postData.contents and appends a row in the column order
 * below, deploy it as a Web App ("Anyone" access), and set that deployment's
 * URL as GOOGLE_SHEETS_WEBAPP_URL in this project's environment variables.
 *
 * Rate limiting here is in-memory per serverless instance — a real cap on a
 * single warm instance, not a global one across every cold start/region. For
 * a single-booth kiosk that's the failure mode worth accepting; swap in a
 * shared store (e.g. Vercel KV) if this ever needs to hold under a targeted flood.
 */

type LeadPayload = {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  emailConsent?: unknown;
  smsConsent?: unknown;
  event?: unknown;
  booth?: unknown;
  company?: unknown; // honeypot
  timestamp?: unknown;
  userAgent?: unknown;
};

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 8;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  // Bound memory: an instance that runs long enough to accumulate many IPs
  // should not grow unboundedly.
  if (hits.size > 5000) hits.clear();
  return recent.length > MAX_PER_WINDOW;
}

function clientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = Array.isArray(fwd) ? fwd[0] : fwd;
  return first?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method not allowed' });
    return;
  }

  const ip = clientIp(req);
  if (rateLimited(ip)) {
    res.status(429).json({ error: 'rate limited' });
    return;
  }

  const body = req.body as LeadPayload;
  if (!isNonEmptyString(body.name) || !isNonEmptyString(body.email)) {
    res.status(400).json({ error: 'missing required fields' });
    return;
  }

  // Honeypot: a filled-in value here means a bot. Respond 200 so it doesn't
  // learn anything, but never forward the row.
  if (isNonEmptyString(body.company)) {
    res.status(200).json({ ok: true });
    return;
  }

  const row = {
    timestamp: isNonEmptyString(body.timestamp) ? body.timestamp : new Date().toISOString(),
    name: String(body.name).slice(0, 200),
    phone: isNonEmptyString(body.phone) ? String(body.phone).slice(0, 40) : '',
    email: String(body.email).slice(0, 200),
    email_consent: body.emailConsent === true,
    sms_consent: body.smsConsent === true,
    event: isNonEmptyString(body.event) ? String(body.event).slice(0, 100) : '',
    booth: isNonEmptyString(body.booth) ? String(body.booth).slice(0, 100) : '',
    user_agent: isNonEmptyString(body.userAgent) ? String(body.userAgent).slice(0, 300) : req.headers['user-agent'] ?? '',
  };

  const webhookUrl = process.env.GOOGLE_SHEETS_WEBAPP_URL;
  if (!webhookUrl) {
    console.error('GOOGLE_SHEETS_WEBAPP_URL is not configured');
    res.status(500).json({ error: 'lead store not configured' });
    return;
  }

  try {
    const relay = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(row),
    });
    if (!relay.ok) throw new Error(`relay responded ${relay.status}`);
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('lead relay failed', err);
    // 502 (not 200): the client's retry queue only re-sends on a non-ok
    // response, and a swallowed failure here would silently lose the lead.
    res.status(502).json({ error: 'relay failed' });
  }
}
