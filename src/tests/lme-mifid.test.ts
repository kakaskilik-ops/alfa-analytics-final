import { describe, it, expect } from "vitest";
import {
  parseLmeMifid,
  lmeBookContext,
  type LmeContract,
} from "../../shared/lmeMifid";

// Constructed parser fixtures only. These values have never been collected or seeded as market data.
const now = Date.parse("2026-12-02T12:00:00Z");
function instrument(extra = "", bid = "100", ask = "102", prompt = "20261203") {
  return `<Instrument><Product>CA</Product><ContractType>F</ContractType><Currency>USD</Currency><PromptDate>${prompt}</PromptDate>${extra}<Venues><Venue Code="EL"><DepthLevels><DepthLevel><Level>1</Level><Bid>${bid}</Bid><Ask>${ask}</Ask><BidSize>2</BidSize><AskSize>3</AskSize><BidTime>20261202 11:40:00.000</BidTime><AskTime>20261202 11:41:00.000</AskTime></DepthLevel></DepthLevels></Venue></Venues></Instrument>`;
}
const xml = (instruments = instrument()) =>
  `<QueryResponse><GeneratedTime>20261202 12:00:00</GeneratedTime><ContractRequested>CA</ContractRequested>${instruments}</QueryResponse>`;
describe("LME MiFID: delayed book is separate from physical evidence", () => {
  it("keeps contract, prompt, venue, UTC side timestamps, lots and quote identity; midpoint is not VWAP", async () => {
    const [r] = await parseLmeMifid(xml(), "CA", now);
    expect(r.value).toBe(100);
    expect(r.unit).toBe("USD/ton");
    expect(r.observed_at).toBe("2026-12-02T11:41:00.000Z");
    expect(r.details).toMatchObject({
      bid: 100,
      ask: 102,
      midpoint: 101,
      spread: 2,
      promptDate: "2026-12-03",
      venue: "EL",
      sizeUnit: "lots",
      physicalPurchases: false,
      volumeIsExecuted: false,
      commercialPrice: false,
      priceInput: false,
      marketBasis: "futures",
      scope: "owner_internal",
    });
    expect(r.details.depths[0].bidSizeLots).toBe(2);
    expect((await parseLmeMifid(xml(), "CA", now + 1000))[0].id).toBe(r.id);
    expect(
      (await parseLmeMifid(xml(instrument("", "101")), "CA", now))[0].id,
    ).not.toBe(r.id);
  });
  it("does not invent the missing side or calculate a midpoint for a crossed book", async () => {
    const [one] = await parseLmeMifid(
      xml(instrument("", "", "102")),
      "CA",
      now,
    );
    expect(one.details.bid).toBe(null);
    expect(one.details.midpoint).toBe(null);
    expect(one.details.valueMeaning).toBe("best_ask");
    const [crossed] = await parseLmeMifid(
      xml(instrument("", "104", "102")),
      "CA",
      now,
    );
    expect(crossed.details.crossed).toBe(true);
    expect(crossed.details.midpoint).toBe(null);
    expect(crossed.details.spread).toBe(null);
  });
  it("filters options, carries, averages, TAS and foreign currency; bounds maturities without merging the 3M tenor", async () => {
    const excluded = [
      "<ContractType>T</ContractType>",
      "<ToPromptDate>20261204</ToPromptDate>",
      "<PromptAverage>202612</PromptAverage>",
      "<PriceCode>TAS</PriceCode>",
      "<Currency>EUR</Currency>",
    ].map((e) => instrument(e));
    const many = ["20261203", "20261204", "20261207", "20261208"].map((d) =>
      instrument("", "100", "102", d),
    );
    const r = await parseLmeMifid(
      xml(
        [
          ...excluded,
          ...many,
          instrument("<PromptCode>3M</PromptCode>", "100", "102", "20270302"),
        ].join(""),
      ),
      "CA",
      now,
    );
    expect(r.map((r) => r.details.promptDate)).toEqual([
      "2026-12-03",
      "2026-12-04",
      "2026-12-07",
      "2027-03-02",
    ]);
    expect(new Set(r.map((r) => r.id)).size).toBe(4);
  });
  it.each([
    (s: string) => '<!DOCTYPE x [<!ENTITY x "TEST_ONLY">]>' + s,
    (s: string) => s.replace("</QueryResponse>", ""),
    (s: string) => s.replace("<ContractRequested>CA", "<ContractRequested>AH"),
    (s: string) => s.replace("20261203", "20261303"),
    (s: string) => s.replace('Code="EL"', 'Code="UNKNOWN"'),
    (s: string) => s.replace("<Level>1", "<Level>6"),
    (s: string) => s.replace("<Bid>100", "<Bid>NaN"),
    (s: string) => s.replace("11:41:00.000", "11:59:00.000"),
    (s: string) => s.replace("11:41:00.000", "13:00:00.000"),
  ])(
    "fails closed on invalid XML, product/clock/unit-depth metadata",
    async (mutate) => {
      await expect(parseLmeMifid(mutate(xml()), "CA", now)).rejects.toThrow();
    },
  );
  it("rejects Mo oxide-derived and alloy products; empty markets do not create prices", async () => {
    await expect(
      parseLmeMifid(xml(), "MD" as LmeContract, now),
    ).rejects.toThrow("lme_unsupported_product");
    expect(
      await parseLmeMifid(xml("<Response>No data</Response>"), "CA", now),
    ).toEqual([]);
  });
  it("keeps independent maturity/venue rows and rejects wrong scope/units in report context", async () => {
    const r = (await parseLmeMifid(xml(), "CA", now))[0];
    const later = {
      ...r,
      id: "TEST_ONLY_NEWER",
      received_at: new Date(now + 1000).toISOString(),
    };
    const c = lmeBookContext([r, later]);
    expect(c).toHaveLength(1);
    expect(c[0].id).toBe("TEST_ONLY_NEWER");
    expect(c[0].bidUsdTon).toBe(100);
    expect(lmeBookContext([{ ...r, unit: "USD/lb" }])).toEqual([]);
    expect(
      lmeBookContext([{ ...r, details: { ...r.details, scope: "public" } }]),
    ).toEqual([]);
  });
});
