#!/bin/sh
# Cloudflare Workers build: copy only the public website files into dist/
# (so README, package.json, the Worker code, the old Vercel api/ folder etc. are never published).
# Runs automatically before `wrangler deploy` and `wrangler dev` (see "build" in wrangler.jsonc).
set -e
rm -rf dist
mkdir dist
cp ./*.html robots.txt sitemap.xml jobs.json _headers _redirects dist/
cp -r assets css js dist/
echo "Built dist/ with $(find dist -type f | wc -l) files"
