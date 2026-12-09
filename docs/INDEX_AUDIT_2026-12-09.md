# ALFA INDEX production audit — 9 December 2026

This change is for owner review. It does not publish prices, deploy functions,
change database data, change source eligibility, or alter model coefficients.
Numerical source extracts and owner-supplied SMM/Argus controls are retained only
in ignored private audit files and the owner's workbook/PDF, outside this public
repository. Controls are diagnostics, never training data or calculation inputs.

## Runtime defect

The deployed `collect-index-ranges` entrypoint calls `Deno.serve(handler)`.
Previously the handler's second argument was an optional injected collector.
Deno supplies `ServeHandlerInfo` as that argument, replacing the collector with an
object. The resulting TypeError was correctly sanitized to
`index_range_collection_failed`, but prevented the daily upstream refresh.

`createHandler(collector)` now binds dependencies before returning the one-argument
request handler. A regression test invokes that returned handler with the second
runtime argument, verifies the private persistence and health-update path, and
retains unauthorized-request, cooldown, and failure tests. No production quota was
reset and no scheduled job was manually forced during this audit.

## Benchmark validation

Matching a report's calculation day to a benchmark is insufficient: an old quote
can be recalculated today. Validation now also requires the actual source
observation date to match the benchmark date. The new offline audit helper checks
complete matching commercial specifications, identity, mass basis, tax basis,
date, primary-document verification and permitted use. Scale diagnostics remain
explicitly separate from measured accuracy.

Run the read-only helper with private complete 13-metal snapshots:

```sh
node --experimental-strip-types scripts/audit-index.mjs \
  --before=work/private-before.json \
  --candidate=work/private-candidate.json \
  --controls=work/private-controls.json \
  --out=work/private-audit.json
```

Controls use `AuditObservation` fields plus `provider`, optional `description` and
`dateWindow`; an unverified date window is not a verified observation date. Output
within the repository is restricted to ignored `work/`. The command does not fetch
sources, mutate databases, calculate fitted coefficients, or publish a report.

## Commercial-basis findings

* Ferroalloy supplier references already quote contained Mo/W. Their documented
  currency conversion does not divide assay a second time. Missing exact assay,
  delivery, tax and lot evidence prevents comparison to another physical series.
* Cobalt's monthly statistical forecast is not a daily physical quote. The newer
  alternative remains quarantined for undisclosed grade and physical basis. Its
  explanatory reason now describes missing independent corroboration without
  asserting an unverified current price jump; eligibility is unchanged.
* The direct rare-metal publisher's unchanged old source dates must not acquire
  new quotation dates after re-fetching. Expired observations stay excluded.
* The copper/zinc official API still returns a dated London reference, not a
  documented physical cash quotation with premium, tax and grade.
* The aluminium output is explicitly conditional on a separately dated FX rate
  and an old CNY period average. FX movement is not a new metal transaction.
* Published supplier bounds, historical observed min–max and model error bounds
  have different meanings. An absent interval remains absent.

Twenty existing source-register targets and four concrete follow-up documents
were rechecked with bounded identified requests. Public HTTP availability did not
establish reuse rights, independent upstream provenance or a comparable usable
price. Chinese producer/aggregator powder, concentrate, APT and FeW70 series were
kept separate from pure-metal and contained-element assessments. Unconfirmed
licences, timeouts and access restrictions were not bypassed.

## Reproducible verification and release boundary

The private audit records the production report, input RPC snapshot, source facts,
job history, RLS policies, migration versions, deployed function code, Cloudflare
deployment and domain asset hashes before changes. Production UI and downloads
were checked against the same captured report using an isolated browser fixture
session, without sending fixture credentials to live private endpoints. This is
not a real owner-key login test. Real anonymous requests and local RLS tests cover
the access boundary separately.

Database tests for the original rare/global fixtures freeze their test clock to
the fixture collection day, as the hybrid test already does. Production freshness
limits were not extended to make old fixtures or real quotes pass. No applied
migration has been rewritten; no migration is required for these fixes.

Local checks: dependency installation, lint, TypeScript/production build, unit,
full database/migration/RLS, Edge Function and browser suites. Exact counts and
limitations are in the private audit deliverables and PR validation evidence.
Owner approval is required before merge/deployment or production ingestion of the
offline candidate. No commercial accuracy target is claimed by this patch.
