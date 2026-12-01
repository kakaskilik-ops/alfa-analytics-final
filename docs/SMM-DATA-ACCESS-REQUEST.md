# Запрос доступа SMM для ALFA ANALYTICS

Подготовлен 1 декабря 2026 года. **Не отправлен. Подписка и расходы не согласованы.**

Получатель: `service.en@smm.cn` — контакт указан на [официальной странице SMM](https://www.metal.com/about-us).

## Готовое письмо

**Subject: ALFA ANALYTICS — authorised widget or API access for 13 physical metal price series**

Hello SMM team,

We operate ALFA ANALYTICS at https://alfammetal.ru. Please advise the permitted, lowest-cost way to display the following SMM physical metal price series in our owner's authenticated, private dashboard. Initially this is personal/internal analytical use by one owner; public redistribution must be quoted and authorised separately.

We are interested in your free official Price Widget first. Please confirm which of the series below it supports and whether you can issue an appId for our domain. We will load your official widget directly, retain its attribution, and will not extract or store its contents.

If the widget cannot cover these series, please provide an API/Database Pro quotation, documentation and a sample response. We require explicit rights for automated retrieval, private display, retention of daily history, conversion to USD/kg and RUB/kg, and internal derived assessments. Please distinguish these rights from a single-user website subscription. No purchase, trial that converts to paid, billing activation or contract acceptance is authorised by this inquiry.

| Metal | Requested physical series                                                           | Existing SMM series ID and link                                                                                                  |
| ----- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| W     | W ≥99.95% bar, EXW China; separately W ingot FOB if the delivery basis is confirmed | [201102250208](https://www-old.metal.com/Tungsten/201102250208), [202212260004](https://www-old.metal.com/Tungsten/202212260004) |
| Mo    | Mo ≥99.95% bar, EXW China                                                           | [201102250481](https://www-old.metal.com/Other-Minor-Metals/201102250481)                                                        |
| FeMo  | FeMo 60–65%, reference grade 60%, EXW China; price per tonne of alloy               | [202107140003](https://www-old.metal.com/Other-Minor-Metals/202107140003)                                                        |
| FeW   | FeW ≥75%, FOB China; price per kg of contained W                                    | [202212260003](https://www-old.metal.com/Tungsten/202212260003)                                                                  |
| Sn    | 1# tin ingot, Sn ≥99.90%, Shanghai warehouses                                       | [201102250140](https://www-old.metal.com/Tin/201102250140)                                                                       |
| Zn    | 0# zinc, Zn ≥99.995%, Shanghai warehouses                                           | [201102250173](https://www-old.metal.com/Zinc/201102250173)                                                                      |
| Cu    | East China 1# copper cathode, Cu+Ag ≥99.9935%                                       | [201102250332](https://www-old.metal.com/Copper/201102250332)                                                                    |
| Al    | A00 primary aluminium ingot, Al ≥99.7%, Wuxi/Shanghai warehouses                    | [201102250311](https://www-old.metal.com/Aluminum/201102250311)                                                                  |
| Cr    | Cr 99%, EXW China; separately FOB China 99%                                         | [201102250234](https://www-old.metal.com/Chromium/201102250234), [202508180002](https://www-old.metal.com/Chromium/202508180002) |
| Co    | Co metal ≥99.8%, delivered consumer works, China                                    | [201102250375](https://www-old.metal.com/Cobalt/201102250375)                                                                    |
| Zr    | Zr sponge ≥99.0%, manufacturer's warehouse, China                                   | [201102250232](https://www-old.metal.com/Other-Minor-Metals/201102250232)                                                        |
| Nb    | Nb ≥99.9%, EXW China                                                                | [201102250606](https://www-old.metal.com/Niobium-Tantalum/201102250606)                                                          |
| Ta    | Ta ingot ≥99.95%, EXW China                                                         | [202211090002](https://www-old.metal.com/Niobium-Tantalum/202211090002)                                                          |

For each series, please confirm the current identifier, publication calendar/time zone, bid/offer or assessed low/high/average meaning, lot size, payment and delivery terms, tax treatment and currency-conversion methodology. Please include observation date, publication timestamp, units, grade, product form, region, minimum/maximum/average, revisions and a permanent source URL in the API sample.

We also need clarification on:

1. The “Tungsten Ingot FOB” page (202212260004) currently says “Ex-works, China” in its delivery description. Which delivery basis is authoritative?
2. Is the FeMo 60% reference price quoted per tonne of the alloy at a standard grade, or per contained metal? Can you supply separate Rotterdam FeMo 65% and FeW 75% series, preserving their contained-metal basis?
3. Which USD representation is explicitly VAT-exclusive? How do the 26 June and 13 November 2026 conversion changes and historical revisions apply to these series? We will not infer tax status from “USD” or remove VAT a second time from export-converted values.
4. Can you provide licensed historical observations on multiple dates for independent validation? Are derived prices and public display subject to separate charges?
5. Please state setup fees, recurring fees, minimum term, API limits, historical coverage, permitted caching/retention, attribution, and any restrictions by country or domain. Please confirm whether a free option covers at least ten of the thirteen requested materials.

Please respond with written permitted-use terms and the available free option or quotation. Credentials must be delivered through your secure channel; no API secrets should be sent to a public repository.

Thank you,

ALFA ANALYTICS — project owner

## Что потребуется после ответа

- Для виджета: публичный appId и подтверждение поддерживаемых рядов. Данные остаются у SMM; виджет не наполняет историю Supabase и не заменяет API.
- Для собственного отображения и истории: согласованные права, документация и серверный доступ. Секреты сохраняются только в Supabase Secrets.
- Если предлагается платный тариф: сначала отдельное согласование владельцем. Цена веб-подписки не означает наличия API или права показа на другом сайте.

Заявка на виджет: https://www.metal.com/price-widget . API: https://www.metal.com/smm-api . Условия: https://www.metal.com/compliance-center/terms-and-conditions .
