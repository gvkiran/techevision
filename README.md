# TecheVision Website

The official website for **TecheVision**, an IT consulting firm. It's a plain, static HTML/CSS/JS
site (no framework), hosted on **Cloudflare Workers** with the custom domain **techevision.com**.
Every push to `main` deploys automatically.

## Structure

```
.
├── *.html              # Pages: index, services, the 6 service pages, clients, learn, jobs, contact, faqs, privacy...
├── css/styles.css      # All styling (colors are CSS variables at the top)
├── js/main.js          # Menu, footer year, form handling + Cloudflare Turnstile
├── js/jobs.js          # Jobs list (reads jobs.json)
├── jobs.json           # Open roles (edit via admin.html, then rerun build-job-schema.py)
├── src/worker.js       # Form handler for /api/contact (emails submissions via Zoho SMTP)
├── wrangler.jsonc      # Cloudflare Worker settings
├── cloudflare-build.sh # Copies only the public files into dist/ before each deploy
├── _headers            # Security headers (+ noindex for sitemap.xml and *.workers.dev)
└── _redirects          # /careers -> /jobs and /page.html -> /page (permanent)
```

## Edit the site

Open any `.html` file and edit the text directly. To change brand colors site-wide,
edit the variables at the top of `css/styles.css`.

### Preview locally
`npm install`, then `npx wrangler dev` and open http://localhost:8787 (forms need test values in a
git-ignored `.dev.vars` file). For a quick look without the forms, just open `index.html`.

## Publishing changes

```bash
git add .
git commit -m "Describe your change"
git push            # to main = live within about a minute
```

Pushes to other branches build preview versions only; `main` is production.

## Forms

The contact form (`contact.html`) and the job-application form (`jobs.html`) post to
`/api/contact`, handled by **`src/worker.js`**. It emails each submission to
`contact@techevision.com` through **Zoho SMTP** (port 465), signed in as the contact@ mailbox
itself, so the mail passes SPF/DKIM/DMARC. The visitor's address is the Reply-To. On success the
visitor lands on `/thanks`.

Spam protection: Cloudflare Turnstile (action and hostname checked), a hidden honeypot field, a
3 s–24 h load-time stamp, a same-site Origin/Referer check, a Workers rate limit, and a block on
sender addresses at our own domain (bots fake "elana@techevision.com", so test with a
non-company address). Blocked submissions log `[contact] blocked: <reason>` in the Worker's logs.

To add a new form: give it `action="/api/contact"`, `method="POST"`, `data-tv-form`, a
`.cf-turnstile` box with a `data-action`, and add it to the `FORMS` list in `src/worker.js`.

## Cloudflare settings

| Setting | Value |
|---|---|
| Worker | `techevision-site` (Workers Builds, connected to this repo, production branch `main`) |
| Deploy command | `npx wrangler deploy` (runs `cloudflare-build.sh` first) |
| Variables | `SMTP_USER` = contact@techevision.com (in `wrangler.jsonc`) |
| Secrets | `SMTP_PASS` = Zoho app password, `TURNSTILE_SECRET` = Turnstile secret key |
| Custom domains | `techevision.com`, `www.techevision.com` (a Redirect Rule sends www → techevision.com) |
| Turnstile site key | `TURNSTILE_SITEKEY` in `js/main.js` |

> If you reset the contact@ password or revoke its app password in Zoho, the forms stop sending:
> create a new app password and update the `SMTP_PASS` secret in Cloudflare.

## Security

- **Content-Security-Policy:** `src/worker.js` adds it to every HTML page with a fresh nonce, so browsers only run
  scripts from this site, Cloudflare (Turnstile, bot detection, analytics beacon) and Google Analytics. Pages must not
  contain inline `<script>` code: put scripts in `js/` files. If you add a new outside service (a widget, a font host,
  an embed), add its host to `cspFor()` or the browser will block it. `CSP_MODE` switches between report-only and enforce.
- Cloudflare: Always Use HTTPS, minimum TLS 1.2, Bot Fight Mode, Certificate Transparency alerts, DNSSEC.

## Domain & DNS

- `techevision.com` is registered at GoDaddy; DNS is hosted at **Cloudflare** (nameservers
  `bella.ns.cloudflare.com`, `rocco.ns.cloudflare.com`).
- Email is **Zoho Mail** (MX, SPF, DKIM `zmail._domainkey`, DMARC records in Cloudflare DNS).
- Google Search Console is verified with a meta tag in `index.html`.
