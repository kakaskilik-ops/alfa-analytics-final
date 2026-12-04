# Global market intelligence expansion — 4 December 2026

294 reviewed source/channel identities; 250 have dated availability checks (not 250 working feeds). Baseline: 143 registered, 17 with saved observations, 15 transporting successfully, five source IDs in selected price centres. New registry candidates remain disabled. Per-series independence is reviewed separately; different URLs are not independent prices.

New exact private profiles: Westmetall LME tin cash (2 Dec: 41900 USD/t → 41.9 USD/kg), Specmetal Cr≥99% (3 Dec: 9545 USD/t → 9.545 USD/kg). Existing profiles/history are retained. Their historical observed envelopes are not confidence intervals. Cobalt 46150 USD/t is quarantined: specification unresolved and 39.5% single-series jump is not independently corroborated. All tax bases remain unknown; no VAT deduction.

SEC EDGAR Freeport Q3 realization statistics are collected using only the public project URL in the identifying agent. Two real production rows saved, daily lease and Cron enabled. These historical mixed-product revenue statistics never become pure-metal spot quotes. SMM/CNMN/Hindalco and other restricted channels are not automatically republished.

Eurostat ingestion is split into idempotent batches of at most 250 records/512KiB, with bounded database-contention retries. Source cooldowns are unchanged. IMF planned collection succeeded 4 December 00:35 UTC; Eurostat's next normal run still needs verification.

Input changes and USD/RUB updates mark a monotonic dirty version. Existing five-minute dispatcher respects its lease, cache and source quotas. Snapshot versions prevent losing changes during calculation. Cached successful runs acknowledge unchanged inputs. Daily 21:50 Moscow fallback remains.

New #tenders page reads existing moderated public monitor and owner-only data centre under RLS. Country/material/procedure/direction filters, primary links, detail and CSV. Initial budgets, bids, awards and contracts remain distinct. Unallocated totals never become unit prices. This is coverage of actually accessible records, not all tenders worldwide. New country feeds require independent access/rights validation.

No claim of 50 useful connections, three independent sources per metal or 3–5% Argus accuracy. Thirteen preliminary saved estimates remain owner-only; independently commercially validated estimates: zero. Argus comparison requires matching date, form, region, contained-metal/product basis and taxes; benchmarks never train price coefficients.

Validation: 98 server tests; 406 unit checks including a successful isolated rerun after CPU-contention timeout; 43 migrations exercised in isolated PostgreSQL with semantic guards, deduplication, source leases, dirty snapshot version, service ACL and owner/other-user/anonymous RLS. Browser checks cover approved home, catalogue, reports and tenders at desktop/mobile sizes. Production release verification is recorded separately after deployment.

Rollback: previous main 10fed31d0f58ecf2f87e10ef0f91d026f818edf9, six verified frontend assets, four old Edge Function bundles, existing reports/history/source configuration backed up privately under work/global-expansion. Additive tables/columns and new observations are retained on rollback; disable new collectors and restore checked previous bundles. Never rewrite applied migrations or delete historical prices.
