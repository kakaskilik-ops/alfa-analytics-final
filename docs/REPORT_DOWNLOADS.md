# Owner price report downloads

Route `#reports`, shown as the last navigation item «Скачать отчёты», is available to the owner behind the existing key/session gate. It uses the same latest saved ALFA INDEX report and formatting as Home and Metals. Analysts cannot mount the owner component or request private index data through this page. No database, RLS, collector, Edge Function, pricing algorithm or homepage component changes.

Each download re-reads the latest complete saved report through existing owner-only RLS. One immutable client snapshot feeds both tables and both currencies. An unavailable calculation blocks export; missing individual prices remain «Нет данных». Saved RUB values are exported as-is, with no new FX calculation. Display rounding is shared with the actual UI; FeMo and FeW retain kg of contained Mo/W. Source date, model date and export time are distinct. Unknown taxes are not labelled as net prices.

Excel contains Home, Metals (Russian alphabetical order), comparison, sources and metadata. The existing safe inline-string XLSX writer is reused, with styling applied only to these new workbooks. Formula-like text remains inert; no macros or external workbook links are added. Report source links are filtered to HTTPS without credentials.

PDF is a real two-page downloadable file, generated locally by pinned MIT packages pdf-lib 1.17.1 and @pdf-lib/fontkit 1.1.1. Its embedded Cyrillic font is DejaVu Sans; the redistribution notice accompanies the unmodified font in public/fonts/LICENSE-DejaVu.txt. PDF code and font are loaded only on demand. No paid service, external font CDN, model call, public data upload or permanently hosted report is used.

Downloads are serialized; navigation/logout aborts in-flight reads and prevents later download. A failure returns a Russian message and leaves formats available for retry. The private download URL is temporary. Existing ALFA INDEX workbook export is unchanged.

Verification covers real downloaded XLSX/PDF contents and Cyrillic extraction, exact numeric correspondence, one report across both sheets, old-page/new-report races, missing prices/report, failed revalidation, missing font with Excel recovery, owner/analyst isolation, mobile viewport, prior homepage/key flow and unchanged frozen pricing/migration files. Production validation uses published code with a fresh read-only database snapshot in an isolated browser test session; the owner's secret is never retrieved.
