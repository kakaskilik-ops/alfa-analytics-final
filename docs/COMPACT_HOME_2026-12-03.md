# Compact ALFA INDEX home prices

The home page now shows one list of 13 materials, with exactly two visible fields per row: Russian metal name and saved ALFA INDEX price. Rows are 44 CSS pixels high. Currency is selected once in the header (RUB/USD); symbols, source notes, indicators, tax labels, unit labels and descriptions are confined to the detail dialog. Unknown values read «Нет данных».

The list replaces the old historical-reference table, rather than adding a second price block. It precedes the currency module so that all 13 rows fit on the first 1920×1080 desktop screen. Currency converter, regional statistics, charts and separately collapsed monthly history remain available below. Catalogue pages keep their existing data and controls.

`useLatestIndexReport` and `alfaIndexReports` are the shared read path for home and ALFA INDEX. They select only the latest complete `public.alfa_index_reports.report`, ordered by its database save time. Saved `usdKg` and `rubKg` are used without recalculation or substitute prices. An invalid report or read failure produces missing values, never an older SMM snapshot or regional buyer price. The 30-second refresh runs while the tab is visible and also on focus/visibility restoration; requests are bounded and cancelled on unmount. New report generation refreshes the ALFA INDEX history display without writing to that history.

Unchanged reports are checked with a small generation-timestamp projection, so the complete historical evidence is downloaded only when a new calculation appears. Price formatting matches ALFA INDEX: up to four decimal places for USD, two for RUB.

The existing owner gate and RLS still govern access. An analyst does not request the owner's private index table. Prices are held in mounted component state only, without adding persistent browser storage. The new detail dialog includes grade/specification, product versus contained-Mo/W basis, tax basis, source/calculation dates, algorithm, source count, source links, limitations and the saved RUB conversion basis. It supports keyboard focus trapping, Escape, background inertness and focus restoration.

There are no database migrations, Edge Function deployments, pricing algorithm changes, source changes, authorization changes or workflow changes in this release. `research/compact-home-invariants.json` protects the four core pricing modules, authentication/configuration files and all 39 existing migration files with SHA-256 checks. The earlier homepage freeze hash is updated only because this replacement is now explicitly authorized by the owner; catalogue/auth hashes are retained.

Verification covers 13-row desktop visibility/44px height, exact saved USD/RUB values, absence of row decorations, detail metadata and keyboard behavior, mobile width, polling updates, read failures, visibility retry, analyst isolation and agreement with ALFA INDEX. Existing catalogue, authentication, currency, news and other page tests remain regression checks.

Rollback: the previous `1bcd7ec0f45bad1375a9edf0d90e3b4c0e179371` frontend's four hash-verified assets and tracked source archive are saved privately under `work/compact-home/backup`; the local tag is `rollback/pre-compact-home-20261203`. Reverting the frontend is sufficient; database/auth rollback is unnecessary because neither is changed.
