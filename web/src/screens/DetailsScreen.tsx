import { useState, type FormEvent } from 'react';

import { submitLead } from '../lib/leadCapture';
import type { Attribution } from '../lib/query';

export default function DetailsScreen({ attribution, onDone }: { attribution: Attribution; onDone: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [emailConsent, setEmailConsent] = useState(false);
  const [smsConsent, setSmsConsent] = useState(false);
  const [company, setCompany] = useState(''); // honeypot
  const [submitting, setSubmitting] = useState(false);

  const canContinue = name.trim().length > 0 && email.trim().length > 0 && !submitting;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canContinue) return;
    setSubmitting(true);
    // Fire-and-forget: submitLead queues on failure rather than throwing, so
    // the visitor moves on to CAPTURE immediately regardless of venue wifi.
    void submitLead({
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      emailConsent,
      smsConsent,
      event: attribution.event,
      booth: attribution.booth,
      company,
    });
    onDone();
  }

  return (
    <form className="screen-pad" onSubmit={handleSubmit}>
      <h2 className="title" style={{ marginBottom: 24 }}>
        A couple of details first
      </h2>

      <div className="field">
        <label className="label" htmlFor="name">
          NAME
        </label>
        <input
          id="name"
          className="input"
          type="text"
          autoComplete="name"
          inputMode="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>

      <div className="field">
        <label className="label" htmlFor="phone">
          PHONE
        </label>
        <input
          id="phone"
          className="input"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>

      <div className="field">
        <label className="label" htmlFor="email">
          EMAIL
        </label>
        <input
          id="email"
          className="input"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>

      {/* Hidden from real visitors; a filled-in value means a bot. */}
      <div className="honeypot" aria-hidden="true">
        <label htmlFor="company">Company</label>
        <input
          id="company"
          name="company"
          tabIndex={-1}
          autoComplete="off"
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
      </div>

      <div className="checkbox-row">
        <input
          id="email-consent"
          type="checkbox"
          checked={emailConsent}
          onChange={(e) => setEmailConsent(e.target.checked)}
        />
        <label htmlFor="email-consent">Email me</label>
      </div>
      <div className="checkbox-row">
        <input id="sms-consent" type="checkbox" checked={smsConsent} onChange={(e) => setSmsConsent(e.target.checked)} />
        <label htmlFor="sms-consent">Text me</label>
      </div>

      <p className="caption" style={{ marginTop: 4 }}>
        Your photo is processed on your phone and never uploaded.
      </p>

      <div className="spacer" />

      <button className="btn btn-primary" type="submit" disabled={!canContinue}>
        Continue
      </button>
    </form>
  );
}
