# Unified ALFA INDEX catalogue and range release — 3 December 2026

The approved homepage component and layout remain unchanged. Home, Metals and ALFA INDEX read the same latest complete `alfa_index_reports.report`, using the existing owner gate, saved USD/RUB values and visible-tab refresh. There is no SMM, supplier-bid, World Bank or browser-computed fallback.

Metals uses 120px cards, four desktop columns, two mobile columns from 360px, search/categories/favorites and RUB/USD. The index table contains exactly the six requested columns. Status, tax, mass basis, specifications, source links, calculations and validation are in the shared metal dialog. Existing advanced model/producer/contract diagnostics have been retained there. Own calculation history is loaded lazily, scoped to metal and exact series key; each actual timestamp/version and saved RUB conversion remains visible. No source history has been backdated into own-index history.

## What the bounds mean

Three explicitly distinct kinds are stored in the report and explained inside the card:

- **Published supplier ranges**: FeMo, FeW, Cr; existing exact bounds and dated FX, unchanged. FeMo and FeW retain kg of contained Mo/W, respectively.
- **Model error envelopes**: Cu, Zn, Co; existing models and validation remain unchanged. No new confidence probability is claimed.
- **Descriptive historical observed envelopes**: W, Mo, Sn, Al, Zr, Nb, Ta. Min/max over actual comparable observations in the available portion of at most 90 calendar days. These are historical variation, not current executable bid/ask, a confidence interval of the present estimate, or a claim of Argus accuracy. No arbitrary percentage widths or premiums.

Five Russian profiles use the already-reviewed Specmetal public charts with exact code, purity, form, USD/kg and anchor reconciliation. Their full historical database is not persisted: only extrema, dates, number of observations and document/legal hashes. The normal collector reuses its existing five detail responses and daily source lease. A one-time summary backfill uses pages already fetched during the preceding authorized source review; it makes no extra upstream calls and resets no cooldowns. Undisclosed upstream remains one chain, not extra independence. Nb/Zr form, lot, region and tax remain unknown; Mo remains an industrial rod.

Tin uses a bounded statistical summary of the public Westmetall LME cash-settlement table, with USD/ton verified on the official overview. Cash, 3-month futures and stocks occupy different columns; only cash is parsed. The selected FTJ/LME cash anchor of 16 November 2026 (46.895 USD/kg) must match the same-date cash observation exactly before any range is admitted. Westmetall is another presentation of LME, not an independent extra price source. It changes no selected center or public quotation.

Aluminum uses actual NBS A00 ingot period averages already stored in the database, translated with the exact current saved CNY/USD rate used by the selected estimate. It is explicitly a conditional FX translation of historical native-currency averages. NBS taxes/circulation costs stay included as published; an unverified VAT rate is never subtracted. Only observed periods count; the system does not pretend to have a complete 90-day series.

All point prices, source counts, specifications, tax status, categories and benchmark deviations are unchanged for identical pricing inputs. Independent accuracy against comparable Argus quotes remains unestablished. A fresh scheduled run can legitimately change prices when new source observations or FX arrive; all surfaces then read that same report.

## Rights and source scope

Westmetall fixed public routes: [cash table](https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Sn_cash), [units/overview](https://www.westmetall.com/en/markdaten.php), [legal notice](https://www.westmetall.com/en/impressum.html), [robots](https://www.westmetall.com/robots.txt). Public legal notice reserves rights to images, graphics and texts. No text, graphics, full page, whole archive or licensed live feed is mirrored, nor is a commercial redistribution licence asserted. Only a small attributed numerical min/max statistic for the owner's private analysis is retained. The source remains private. Robots is an access control check, not a copyright licence. Changed terms, denial, challenge, changed schema or unit stop collection; no login, API scraping, paid access or archive enumeration.

The new protected `collect-index-ranges` worker makes at most four fixed-route GETs per 86400 seconds, including manually invoked requests. It uses the existing server-only collector token, job lease and error log. The hourly Cron is a dispatcher; it does not fetch hourly. Five rare profiles continue on the existing source's 86400-second lease. No quota is reset.

## Database and release

One append-only range-summary migration adds owner-only RLS reads, service-only validated ingestion and a new disabled-by-default job. No old migration is modified. Previously applied migration 41's scoped 30-second input-RPC deadline and all role limits are preserved. The input snapshot incorporates eligible summaries and its content hash; revision `.5` appends a new report/history rather than editing old calculations. The expected revision is advanced only after the new worker and summaries are ready. Safe activation is project-guarded for `vlfzjvwgrvyllvshwmzr` only.

Before deployment retain all prior reports/history, input RPC definition, job/schedule settings, old Edge bundles and main commit. Rollback disables only the new range job/Cron, restores the previous input function/expected revision and Edge functions, and republishes the retained production commit. Keep summaries and historical reports; no deletion or migration-history rewrite. No DNS, Cloudflare account settings, SSL, other Supabase projects, paid service or owner credential changes.
