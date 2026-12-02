import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseContract, contractExcerpt } from "../../shared/prozorroContracts";
const contracts = JSON.parse(
    readFileSync("tests/fixtures/index4/contracts.json", "utf8"),
  ),
  fx = JSON.parse(
    readFileSync("tests/fixtures/index4/contract-fx.json", "utf8"),
  ),
  now = Date.parse("2026-12-02T15:00:00Z");
it("verifies real full-contract masses, direct net unit prices and single-item net allocation without guessing VAT", () => {
  const rows = contracts.flatMap((c: unknown) => parseContract(c, fx, now));
  expect(rows).toHaveLength(3);
  expect(rows.map((r: { value: number }) => r.value)).toEqual([
    4800, 4500, 4200,
  ]);
  expect(rows.map((r: { quantityKg: number }) => r.quantityKg)).toEqual([
    29.72, 2.5, 2.75,
  ]);
  expect(rows[0].periodStart).toBe("2026-11-13");
  expect(rows[1].periodStart).toBe("2026-11-26"); // Local signing day, not the previous UTC day.
  expect(
    rows.map(
      (r: { normalization: { usdPerKg: number } }) => r.normalization.usdPerKg,
    ),
  ).toEqual([105.6144, 99.513, 92.87880000000001]);
  expect(
    rows.every(
      (r: {
        specification: { taxStatus: string; vatRate: null };
        isPriceInput: boolean;
        deliveryConfirmed: boolean;
      }) =>
        r.specification.taxStatus === "excluded" &&
        r.specification.vatRate === null &&
        !r.isPriceInput &&
        !r.deliveryConfirmed,
    ),
  ).toBe(true);
});
it("does not allocate a multi-item contract total, invent its own quantity, infer a VAT rate or reuse another FX date", () => {
  const copy = () => JSON.parse(JSON.stringify(contracts[0])),
    multi = copy();
  multi.data.items.push({ ...multi.data.items[0], id: "TEST_ONLY_EXTRA" });
  expect(parseContract(multi, fx, now)).toEqual([]);
  const noQty = copy();
  delete noQty.data.items[0].quantity;
  noQty.data.quantity = 29.72;
  expect(parseContract(noQty, fx, now)).toEqual([]);
  const noNet = copy();
  delete noNet.data.value.amountNet;
  expect(parseContract(noNet, fx, now)).toEqual([]);
  const bad = copy();
  bad.data.items[0].unit.value = {
    currency: "UAH",
    valueAddedTaxIncluded: false,
    amount: 1,
  };
  expect(() => parseContract(bad, fx, now)).toThrow(
    "dc_contract_amount_mismatch",
  );
  const native = parseContract(contracts[1], [], now)[0];
  expect(
    (native.normalization as { usdPerKg: number | null }).usdPerKg,
  ).toBeNull();
  expect(native.value).toBe(4500);
});
it("retains only source-relevant fields, never copying addresses, identities or signed document URLs", () => {
  const c = JSON.parse(JSON.stringify(contracts[0]));
  c.data.buyer = { contactPoint: { email: "TEST_ONLY_PRIVATE" } };
  c.data.suppliers = [{ identifier: { id: "TEST_ONLY_ID" } }];
  c.data.documents[0].url = "https://example.test?Signature=TEST_ONLY";
  const excerpt = JSON.stringify(contractExcerpt(c));
  expect(excerpt).not.toContain("TEST_ONLY_PRIVATE");
  expect(excerpt).not.toContain("TEST_ONLY_ID");
  expect(excerpt).not.toContain("Signature");
});
