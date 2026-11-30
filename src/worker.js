// TecheVision website on Cloudflare Workers (static assets + this script).
//
// The pages, CSS, JS and images are served straight from dist/ (built by cloudflare-build.sh).
// This script only runs for /api/* and handles the Contact and Job-application forms: it checks
// the submission, verifies Cloudflare Turnstile, and emails it to contact@techevision.com through
// Zoho SMTP, signed in as contact@ (so SPF/DKIM/DMARC pass).
//
// Cloudflare doesn't run nodemailer, so this file talks SMTP directly over a TLS socket
// (cloudflare:sockets). Port 465 is allowed; only port 25 is blocked on Cloudflare.
//
// Settings (Workers & Pages → techevision-site → Settings → Variables and Secrets):
//   SMTP_USER        = contact@techevision.com (plain variable, set in wrangler.jsonc)
//   SMTP_PASS        = Zoho app-specific password for that mailbox (type: Secret)
//   TURNSTILE_SECRET = Cloudflare Turnstile secret key (type: Secret). Without it the forms refuse to send.
// Optional:
//   SMTP_HOST  = smtppro.zoho.com (default)     SMTP_PORT = 465 (default, SSL)
//   MAIL_TO    = where submissions go (default: SMTP_USER)
// Binding: FORM_RATE_LIMITER (Workers Rate Limiting, configured in wrangler.jsonc).

import { connect } from 'cloudflare:sockets';

const FORMS = {
  contact: {
    action: 'contact',
    subject: (f) => 'New contact from techevision.com' + (f.subject_line ? ': ' + f.subject_line : ''),
    required: ['email'],
    fields: [
      ['name', 'Name', 120],
      ['email', 'Email', 254],
      ['subject_line', 'Subject', 200],
      ['message', 'Message', 5000],
    ],
  },
  application: {
    action: 'application',
    subject: (f) => 'New job application' + (f.role ? ': ' + f.role : '') + (f.name ? ' (' + f.name + ')' : ''),
    required: ['name', 'phone', 'email', 'visa_type', 'sponsorship_required'],
    fields: [
      ['name', 'Name', 120],
      ['phone', 'Phone', 40],
      ['email', 'Email', 254],
      ['role', 'Role', 200],
      ['visa_type', 'Visa / work authorization', 100],
      ['visa_validity', 'Visa validity', 100],
      ['sponsorship_required', 'Sponsorship required', 100],
      ['message', 'Message', 5000],
    ],
  },
};

// Domains no outside visitor would use as their own address.
const OWN_DOMAINS = ['techevision.com'];

// Logs which spam rule caught a submission (no personal data), visible in Cloudflare real-time logs.
function drop(reason) { console.log('[contact] blocked: ' + reason); }

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

// Rate limits, both keyed by visitor IP:
//  - Cloudflare's Rate Limiting binding: at most 3 submissions a minute, enforced across Cloudflare's network.
//  - Per-instance backstop: at most 5 submissions per 10 minutes.
async function rateLimited(env, ip) {
  if (env.FORM_RATE_LIMITER) {
    try {
      const { success } = await env.FORM_RATE_LIMITER.limit({ key: ip });
      if (!success) return true;
    } catch (e) { /* if the limiter is unavailable, fall back to the local window */ }
  }
  return localRateLimited(ip);
}
const hits = new Map();
function localRateLimited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < win);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 5;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function oneLine(s) { return String(s).replace(/[\r\n\t]+/g, ' ').trim(); }

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
  'Cache-Control': 'no-store',
};

function page(status, title, msg) {
  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />'
    + '<meta name="robots" content="noindex" /><title>' + esc(title) + ' | TecheVision</title><link rel="stylesheet" href="/css/styles.css" /></head>'
    + '<body><section class="section"><div class="container" style="max-width:640px;text-align:center;padding:80px 20px">'
    + '<h1>' + esc(title) + '</h1><p>' + msg + '</p>'
    + '<p><a class="btn btn--primary" href="javascript:history.back()">Go back</a></p></div></section></body></html>';
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS } });
}

function redirect(request, path) {
  return new Response(null, { status: 303, headers: { Location: new URL(path, request.url).toString(), ...SECURITY_HEADERS } });
}

// ---------- Email building ----------

function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function wrap76(s) { return s.replace(/.{1,76}/g, '$&\r\n'); }
// Header text: plain ASCII as-is, otherwise RFC 2047 encoded-word.
function hdr(s) { return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + b64(s) + '?='; }
function addr(name, email) {
  const n = oneLine(name || '').replace(/["\\]/g, '');
  return n ? (/^[\x20-\x7e]*$/.test(n) ? '"' + n + '"' : hdr(n)) + ' <' + email + '>' : '<' + email + '>';
}

function buildMessage({ from, fromName, to, replyTo, replyName, subject, text, html }) {
  const boundary = 'tv-' + crypto.randomUUID();
  return [
    'From: ' + addr(fromName, from),
    'To: <' + to + '>',
    'Reply-To: ' + addr(replyName, replyTo),
    'Subject: ' + hdr(subject),
    'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    'Message-ID: <' + crypto.randomUUID() + '@techevision.com>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(b64(text)),
    '--' + boundary,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(b64(html)),
    '--' + boundary + '--',
    '',
  ].join('\r\n');
}

// ---------- Minimal SMTP client (implicit TLS on 465) ----------

async function smtpSend({ host, port, secure, user, pass, from, to, message }) {
  const socket = connect({ hostname: host, port }, { secureTransport: secure ? 'on' : 'off' });
  const writer = socket.writable.getWriter();
  const reader = socket.readable.getReader();
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = '';

  async function reply() {
    const lines = [];
    for (;;) {
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        lines.push(line);
        if (/^\d{3}(?: |$)/.test(line)) return { code: Number(line.slice(0, 3)), text: lines.join(' | ') };
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('connection closed by server');
      buf += dec.decode(value, { stream: true });
    }
  }
  async function step(name, line, ok) {
    if (line !== null) await writer.write(enc.encode(line + '\r\n'));
    const r = await reply();
    if (!ok.includes(r.code)) throw new Error(name + ' failed: ' + r.code + ' ' + r.text.slice(0, 200));
    return r;
  }

  const run = (async () => {
    await step('greeting', null, [220]);
    await step('EHLO', 'EHLO techevision.com', [250]);
    await step('AUTH', 'AUTH PLAIN ' + b64('\0' + user + '\0' + pass), [235]);
    await step('MAIL FROM', 'MAIL FROM:<' + from + '>', [250]);
    await step('RCPT TO', 'RCPT TO:<' + to + '>', [250, 251]);
    await step('DATA', 'DATA', [354]);
    // Dot-stuffing: any line starting with "." gets an extra ".".
    const body = message.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    await step('message', body + (body.endsWith('\r\n') ? '' : '\r\n') + '.', [250]);
    try { await writer.write(enc.encode('QUIT\r\n')); } catch (e) {}
  })();

  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timed out')), 20000); });
  try {
    await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
    try { await socket.close(); } catch (e) {}
  }
}

// ---------- Cloudflare Turnstile (human check) ----------
// The token must be valid, unused, issued for this form, and solved on the page this
// request came from (techevision.com, or the *.workers.dev test address).

async function verifyTurnstile(env, token, ip, expectedAction, expectedHost) {
  if (!env.TURNSTILE_SECRET) return { ok: false, reason: 'turnstile-not-configured' };
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return { ok: false, reason: 'turnstile-missing' };
  // TURNSTILE_VERIFY_URL is only for local tests and is ignored unless it points at this machine.
  let verifyUrl = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
  try { const t = new URL(env.TURNSTILE_VERIFY_URL || ''); if (['localhost', '127.0.0.1'].includes(t.hostname)) verifyUrl = t.toString(); } catch (e) {}
  let result;
  try {
    const r = await fetch(verifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    });
    if (!r.ok) throw new Error('siteverify ' + r.status);
    result = await r.json();
  } catch (e) {
    return { ok: false, reason: 'turnstile-unreachable' };
  }
  if (!result.success) return { ok: false, reason: 'turnstile-failed:' + (result['error-codes'] || []).join('+') };
  if (result.action !== expectedAction) return { ok: false, reason: 'turnstile-wrong-action' };
  if (String(result.hostname || '').toLowerCase() !== expectedHost.split(':')[0]) return { ok: false, reason: 'turnstile-wrong-hostname' };
  return { ok: true };
}

// ---------- Request handler ----------

async function handleForm(request, env) {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST', ...SECURITY_HEADERS } });
  }

  // Only accept posts coming from this site's own pages.
  const host = new URL(request.url).host.toLowerCase();
  const o = request.headers.get('origin');
  const origin = o && o !== 'null' ? o : request.headers.get('referer');
  let oh = '';
  try { oh = new URL(origin).host.toLowerCase(); } catch (e) {}
  if (!origin) {
    drop('no-origin');
    return page(400, 'Message not sent', 'Please send your message from the form on techevision.com, or email us directly at <a href="mailto:contact@techevision.com">contact@techevision.com</a>.');
  }
  if (oh !== host) return page(403, 'Not allowed', 'Please use the form on techevision.com.');

  let f = {};
  try {
    const fd = await request.formData();
    for (const [k, v] of fd.entries()) if (typeof v === 'string') f[k] = v;
  } catch (e) { f = {}; }
  const ip = oneLine(request.headers.get('cf-connecting-ip') || 'unknown');
  const back = '/thanks';

  // Spam traps. Bots are sent to the normal thank-you page so they learn nothing.
  if (f._gotcha) { drop('honeypot'); return redirect(request, back); }
  const started = Number(f._ts), age = Date.now() - started;
  if (!started) {
    drop('no-timestamp');
    return page(400, 'Message not sent', 'Please reload the page and try again (the form needs JavaScript turned on), or email us directly at <a href="mailto:contact@techevision.com">contact@techevision.com</a>.');
  }
  if (age < 3000) { drop('too-fast'); return redirect(request, back); }
  if (age > 24 * 60 * 60 * 1000 || age < -60000) {
    drop('stale-timestamp');
    return page(400, 'Message not sent', 'This page has been open a long time. Please reload it and send your message again.');
  }

  const type = FORMS[f.form_type] ? f.form_type : 'contact';
  const def = FORMS[type];

  // Cloudflare Turnstile: the browser must have passed the human check on this page.
  const ts = await verifyTurnstile(env, f['cf-turnstile-response'], ip, def.action, host);
  if (!ts.ok) {
    drop(ts.reason);
    if (ts.reason === 'turnstile-not-configured') console.error('[contact] TURNSTILE_SECRET is not set');
    return page(400, 'Message not sent', 'We couldn\'t confirm the security check. Please go back, wait for the check under the form to finish, and send again &mdash; or email us directly at <a href="mailto:contact@techevision.com">contact@techevision.com</a>.');
  }

  if (await rateLimited(env, ip)) {
    return page(429, 'Too many submissions', 'Please wait a few minutes and try again, or email us at <a href="mailto:contact@techevision.com">contact@techevision.com</a>.');
  }

  const data = {};
  for (const [key, , max] of def.fields) {
    let v = typeof f[key] === 'string' ? f[key].trim() : '';
    if (v.length > max) v = v.slice(0, max);
    data[key] = v;
  }
  const missing = def.required.filter((k) => !data[k]);
  if (missing.length || !EMAIL_RE.test(data.email)) {
    return page(400, 'Please check the form', 'A required field is missing or the email address looks invalid. Please go back and try again.');
  }

  const senderDomain = data.email.split('@').pop().toLowerCase();
  if (OWN_DOMAINS.includes(senderDomain)) {
    drop('own-domain-sender');
    return page(400, 'Please use your own email address', 'Enter the email address where you would like us to reply, then send your message again.');
  }

  const user = env.SMTP_USER, pass = env.SMTP_PASS;
  if (!user || !pass) {
    console.error('[contact] SMTP_USER / SMTP_PASS not configured');
    return page(500, 'Message not sent', 'Sorry, our form is temporarily unavailable. Please email us directly at <a href="mailto:contact@techevision.com">contact@techevision.com</a>.');
  }

  const rows = def.fields
    .filter(([key]) => data[key])
    .map(([key, label]) => '<tr><td style="padding:8px 12px;border:1px solid #ddd;background:#f6f8f7;font-weight:bold;vertical-align:top;white-space:nowrap">'
      + esc(label) + '</td><td style="padding:8px 12px;border:1px solid #ddd;white-space:pre-wrap">' + esc(data[key]) + '</td></tr>')
    .join('');
  const text = def.fields.filter(([key]) => data[key]).map(([key, label]) => label + ': ' + data[key]).join('\n');
  const meta = 'Submitted ' + new Date().toUTCString() + ' from ' + (host || 'techevision.com');
  // Mark mail from the Cloudflare test address so it's easy to tell apart from real enquiries.
  const testTag = host.endsWith('.workers.dev') || host.startsWith('localhost') ? '[Cloudflare TEST] ' : '';

  const port = Number(env.SMTP_PORT || 465);
  try {
    await smtpSend({
      host: env.SMTP_HOST || 'smtppro.zoho.com',
      port,
      secure: env.SMTP_SECURE ? env.SMTP_SECURE !== 'off' : port === 465,
      user, pass,
      from: user,
      to: env.MAIL_TO || user,
      message: buildMessage({
        from: user, fromName: 'TecheVision Website',
        to: env.MAIL_TO || user,
        replyTo: data.email, replyName: data.name || data.email,
        subject: (testTag + oneLine(def.subject(data))).slice(0, 200),
        text: text + '\n\n' + meta,
        html: '<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">' + rows + '</table>'
          + '<p style="color:#888;font-size:12px;font-family:Arial,sans-serif">' + esc(meta) + '</p>',
      }),
    });
  } catch (err) {
    console.error('[contact] send failed:', err && err.message);
    return page(502, 'Message not sent', 'Sorry, something went wrong sending your message. Please try again in a minute, or email us directly at <a href="mailto:contact@techevision.com">contact@techevision.com</a>.');
  }

  return redirect(request, back);
}

// ---------- Worker entry point ----------

// ---------------------------------------------------------------------------
// Content-Security-Policy for HTML pages.
// The browser only runs scripts from this site and the few services listed here.
// Each page gets a fresh nonce so Cloudflare's own bot-detection script (Bot Fight
// Mode injects it inline) keeps working: Cloudflare copies the nonce onto it.
// CSP_MODE 'report' = log violations only; 'enforce' = block them.
const CSP_MODE = 'enforce';
function cspFor(nonce) {
  return [
    "default-src 'self'",
    "script-src 'self' 'nonce-" + nonce + "' https://challenges.cloudflare.com https://www.googletagmanager.com https://static.cloudflareinsights.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https://*.google-analytics.com https://*.googletagmanager.com",
    "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://cloudflareinsights.com",
    "frame-src https://challenges.cloudflare.com https://www.google.com",
    "worker-src 'self' blob:",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "upgrade-insecure-requests",
  ].join('; ');
}
function withCsp(response) {
  const type = response.headers.get('Content-Type') || '';
  if (!type.includes('text/html')) return response;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = btoa(String.fromCharCode(...bytes));
  const out = new Response(response.body, response);
  out.headers.set(CSP_MODE === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only', cspFor(nonce));
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/contact') return withCsp(await handleForm(request, env));
    // Everything else is the static site (pages, redirects, 404 page), plus the CSP header on HTML.
    return withCsp(await env.ASSETS.fetch(request));
  },
};
