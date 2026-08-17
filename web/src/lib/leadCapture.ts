/**
 * Lead submission with a localStorage retry queue. Booth wifi drops; the
 * lead must not be lost when it does, so a failed POST is queued and
 * retried on reconnect rather than surfaced as an error to the visitor —
 * the DETAILS screen already moved on by the time it would matter.
 */

export type Lead = {
  name: string;
  phone: string;
  email: string;
  emailConsent: boolean;
  smsConsent: boolean;
  event: string;
  booth: string;
  /** Honeypot: real visitors never fill this in — it's visually hidden. */
  company: string;
};

type QueuedLead = Lead & { timestamp: string; userAgent: string };

const QUEUE_KEY = 'gfm.leadQueue.v1';
const ENDPOINT = '/api/lead';

function readQueue(): QueuedLead[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedLead[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedLead[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Best effort — losing the queue is better than throwing on the DETAILS screen.
  }
}

async function post(lead: QueuedLead): Promise<boolean> {
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lead),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Fire-and-forget: submits immediately, queues on failure. Never throws. */
export async function submitLead(lead: Lead): Promise<void> {
  const queued: QueuedLead = { ...lead, timestamp: new Date().toISOString(), userAgent: navigator.userAgent };
  const ok = await post(queued);
  if (!ok) writeQueue([...readQueue(), queued]);
}

let flushing = false;

export async function flushLeadQueue(): Promise<void> {
  if (flushing) return;
  const queue = readQueue();
  if (!queue.length) return;
  flushing = true;
  try {
    const remaining: QueuedLead[] = [];
    for (const lead of queue) {
      const ok = await post(lead);
      if (!ok) remaining.push(lead);
    }
    writeQueue(remaining);
  } finally {
    flushing = false;
  }
}

/** Call once at app start: retries on reconnect and on a slow interval as a backstop. */
export function startLeadQueueFlusher(): () => void {
  void flushLeadQueue();
  const onOnline = () => void flushLeadQueue();
  window.addEventListener('online', onOnline);
  const interval = window.setInterval(() => void flushLeadQueue(), 30_000);
  return () => {
    window.removeEventListener('online', onOnline);
    window.clearInterval(interval);
  };
}
