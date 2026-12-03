# ALFA INDEX: validation, quote age and reserve collection

This change preserves the existing eight preliminary/reference estimates and all public price, owner-key, AI and news surfaces. It does not claim eight independently validated commercial prices or Argus accuracy.

## What is connected

- Owner-only ALFA INDEX now exports an XLSX workbook containing all 13 materials, actual USD/RUB estimates, input dates/age, specification and mass basis, source URLs, method, confidence, confirmed net-tax prices only, regional producer evidence and validation coverage.
- Owner can import up to 25 Argus reference observations per CSV/JSON batch, preview conversion, attest private-use rights, then save append-only revisions. The empty CSV template contains no example prices. CSV can be edited in Excel. The existing legacy benchmark importer remains available.
- `owner-operations` verifies the actual Supabase user against the site owner before import or validation. New RPCs are service-only; benchmark table SELECT is subject to existing owner RLS. No browser writes, public reads, model-training access or privileged keys are added.
- Date-only benchmarks stay dates; no publication timestamp is invented. USD/ton and USD/lb conversions use exact mass factors. Foreign-currency imports require a separately evidenced, historically dated USD rate, not today's rate. Unknown VAT is preserved and blocks a net-tax comparison.
- Validation uses only immutable reports saved before benchmark import, the same calculation date, full matching grade/form, region, country, delivery, payment, quantity band, tax and product/contained-metal basis. Incomplete physical terms block comparison with a stated reason. Multiple labels for one profile/date do not multiply evidence; conflicting labels are excluded.
- 30/60/90-day windows report actual saved calculation days, matched sample count, MAPE, signed bias and MAE if comparable data exist. They do not reconstruct earlier predictions from today's history. Owner attestation is not independent document verification, so no automatic accuracy or public-publication promotion occurs.
- References never enter `alfa_index_inputs()`, `market3_benchmarks` or source calibration. Import cannot move a price or change its input fingerprint.
- Adaptive aggregation now actually excludes Tukey-IQR outliers before the weighted median, input range and source count. Previously it only flagged them. One upstream publisher gets one vote; older observations of an otherwise comparable profile get zero weight. Reliability weights remain based on measured paired errors where sufficient, otherwise a symmetric neutral prior with no reliability claim is used.
- Revision `2026-12-03.3` adds input-age metadata. A new calculation timestamp never refreshes the source quotation date.

## Reserve producer channel and real verification

Primary collection remains the public Vedanta Metal Bazaar catalogue. An official BALCO [price-circular page](https://www.balcoindia.com/what-we-do/our-products/price-circular/) provides an alternative immutable PDF channel. Only links actually present on that page are accepted; no private portal API, bucket enumeration or guessed URLs are used. Known HZL PDF links from a prior successful catalogue snapshot can be retained in the private cursor, with their original dates.

The reserve is used for temporary transport/timeout/5xx errors only. 401/403/429, changed permission text, robots denial and schema failures do not activate a workaround. Each daily collection still rechecks the explicit attributed, noncommercial-use permission and robots. The reserve has the same upstream corporate group; it is not a second independent price source.

A real reserve request, with only the primary catalogue's 503 simulated locally, downloaded the official [2 December circular](https://d2cwogunyrfjf.cloudfront.net/wp-content/uploads/2026/12/PrimaryAL-PriceList-02.12.2026.pdf): P1020/EC ingot 320,000 INR/metric tonne, 3.45568 USD/kg using the dated Frankfurter reference rate 0.010799 on 2 December. VAT remains unknown. This is separate regional evidence, not a new selected global estimate or a production collector invocation. The newer 3 December producer observation remains in the database; a fallback does not overwrite it with an older price.

Production source cooldowns must not be reset to force a new collection. The producer's next eligible source check after the previous release is 4 December 08:52:58 UTC. The existing daily calculation remains 18:50 UTC / 21:50 Moscow, with revision-aware five-minute catch-up and existing leases.

## Further primary-source investigation

- [CNMN, 2 December minor-metal table](https://www.cnmn.com.cn/ShowNews1.aspx?id=475754) carries W/Mo/Cr/Nb/Zr figures but republishes SHMET. It is not another independent assessment. Public reading does not provide confirmed systematic reuse rights; it was not ingested.
- [A 1 December named Hubei supplier listing](https://www.qqthj.com/news/202612013700648.html) gives Mo41% concentrate, but the numeric quote is concealed. A concentrate is not pure Mo; neither a hidden price nor an unevidenced conversion premium is admitted.
- [Ulba procurement methodology](https://www.ulba.kz/files/2c7h8PUywhixW9eSYGmL1G8dT62xQoBroPEDOwZV.pdf) documents supplier RFQs and material-content bases. It contains no current pure Nb/Ta price or demonstrated processing-cost bridge. Stoichiometric Ta content alone cannot price finished metal.
- [Elmet's primary DLA contract document](https://investors.theelmetgroup.com/sec-filings/content/0001213900-26-099734/ea030468201ex10-5.htm) explicitly leaves unit prices to delivery-order negotiation. The aggregate guaranteed/maximum contract amount is not a unit W-metal price; the material is ore/concentrate/sodium tungstate.
- Public chemical catalogues mainly quote gram-scale laboratory Zr/Ta materials, not industrial wholesale lots. Asian Metal's current Nb fields require sign-in; Indian secondary reports mix older ferroniobium and retail powder listings. No fictitious independent price source was added from these pages.

Previously reviewed HZL/BALCO remain usable only for attributed owner-private noncommercial research; commercial/public redistribution is not licensed. SMM/SHMET, CCMN, Shree, ChinaTungsten and current exchange feeds still need appropriate permission/access. Aggregator mirrors are not independent publishers. No paid service or access-control workaround was used.

## Unresolved by metal

| Material | Current admissible selected basis | Remaining limitation |
|---|---|---|
| W | None | Industrial ingot/powder physical terms, fresh legal independent prices; raw-material deal totals and specialised sheet cost do not suffice. |
| Mo | None | Pure metal price; concentrate/oxide/FeMo need measured yield, energy, processing and paired holdout data. |
| FeMo | Dated contained-Mo supplier guidance | Physical quantity/delivery/tax and independent matched sources absent. |
| FeW | Dated contained-W supplier guidance | Same; cannot equate kg alloy with kg W without certified assay. |
| Sn | Dated supplier guidance | Exact physical terms and independent current prices absent. |
| Zn | Daily London reference forecast; separate HZL regional producer offer | London/India profiles are not interchangeable; no independently validated global physical premium. |
| Cu | Daily London reference forecast | Physical cathode/delivery/tax profile and independent benchmark absent. |
| Al | Dated Chinese wholesale survey; separate BALCO regional offer | Survey VAT and physical terms unknown; cannot pool unlike Chinese/Indian profiles. |
| Cr | Dated supplier guidance | Grade/lot/delivery comparability and independent current observations insufficient. |
| Co | Monthly IMF-based forecast | Monthly observation is not a daily trade; upstream grade/region ambiguity and wide uncertainty remain. |
| Zr | None | Nuclear/Hf-containing sponge and fabricated/laboratory products cannot be pooled; industrial matched observations and processing costs absent. |
| Nb | None | FeNb, powder/retail and pure metal are different products; no complete current bulk metal profile. |
| Ta | None | Capacitor powder/industrial ingot/Ta2O5 differ; no measured current raw-to-metal bridge or comparable independent prices. |

Three independent comparable sources per metal, ten independently validated commercial estimates and 3–5% Argus accuracy are **not achieved**. No matched primary Argus references or 30/60/90 days of frozen daily calculations are currently available. Missing values and net-tax prices stay empty, not zero.

## Release and rollback

Before production changes, a private backup contains five full frozen reports, 65 history rows, prior source metadata/schedule, previous frontend's four hash-verified assets and tracked source archive. Local rollback tag `rollback/pre-index-validation-20261203` points to `e43580b5a81cddc7ff14a8d0b003fb296bd2948a`.

Deploy checked compute revision first, then apply the additive CLI-created migration, then deploy owner operations and producer worker. The migration never edits old migration history, resets source limits or changes public prices/auth. Revert to the tagged code/functions and prior source metadata/revision on a critical error; retain the additive benchmark table, its imported data and migration history. Frontend uses the existing GitHub Actions / Cloudflare Pages workflow, without DNS/SSL/domain/tariff changes.
