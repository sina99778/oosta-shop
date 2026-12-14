# Oosta brand and rank tracking release

Production release 20261215-brand. Only admin components and shared JSON-LD were changed in the web application. Landing components, public styles and 3D assets were excluded. The short alias and Telegram channel follow the existing storefront identity and footer. Two WebP covers, two guides and four contextual article edits were published through the existing blog schemas in one transaction. The original article bodies are backed up in the root-only shared directory. Each change has an audit entry.

## Verification

- npm run verify including isolated database, customer and anonymous denial, invalid input and successful admin event persistence passed. Affected API, contracts and web ESLint passed. Both audits reported zero advisories. Workspace build and both isolated production images succeeded. No migration or dependency change.
- The Python suite passed on workstation and server. The timer refreshed both files. Query-only rows are separate from query-page rows. Page query strings and fragments are stripped. The API validates both independent snapshots on a read-only mount. A failed secondary update preserves its older file. Both snapshots use the existing 2 MB cap. Rank requests stop before publishing if either dimension set hits 10000 rows. At that point add pagination and partitioning before increasing the caps.
- The ADMIN router protects overview and change writes. POST /admin/seo/changes accepts only a calendar date and a short note. No customer data should be entered. The VPS proxy initially returned 405 for POST. A dedicated HTTPS-only route fixed this. Guests received 401, PATCH 405 and overview remained private/no-store. A real sitemap submission was recorded through the panel and persisted after reload. Payments, orders and private ticket paths were not modified.
- Live checks covered the two new cover URLs, links, both guides in the sitemap, homepage sameAs and the logged-in rank chart, Iran and mobile filters, missing brand data and future interval protection. Google accepted the sitemap, processing pending. No new rankings can be inferred from submission.

## Measurement limits

The report uses a rolling 90-day final Web data request and 28-day charts. The first date is the requested boundary, not a guarantee of observations. Rare terms may be withheld. Comparisons use impression-weighted positions, exclude the change date and compare equal calendar windows. Dates use the Search Console Pacific day. Changes on one day have the same baseline. In-panel alerts require a decline of at least two positions and three impressions in each period. No external notifications or outreach were sent. The original 28-day overview and CSV preview remain independent.
