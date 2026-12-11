import { describe, expect, it } from "vitest";
import {
  MoneyValidationError,
  assertNonNegativePaise,
  assertPositivePaise,
  formatInrFromPaise,
  paiseToDecimalString,
  paiseToSafeNumber,
  parseRupeesToPaise,
  sumPaise,
  toPaiseBigInt,
} from "@/lib/money";

describe("Integer paise utilities", () => {
  it("parses exact rupee strings without floating-point drift", () => {
    expect(parseRupeesToPaise("0")).toBe(0n);
    expect(parseRupeesToPaise("185")).toBe(18500n);
    expect(parseRupeesToPaise("1544.5")).toBe(154450n);
    expect(parseRupeesToPaise("1544.50")).toBe(154450n);
    expect(parseRupeesToPaise("₹1,12,480.00")).toBe(11248000n);
    expect(parseRupeesToPaise("19.99")).toBe(1999n);
    expect(parseRupeesToPaise("-74.25")).toBe(-7425n);
  });

  it("rejects malformed strings and more than 2 decimal places", () => {
    expect(() => parseRupeesToPaise("")).toThrow(MoneyValidationError);
    expect(() => parseRupeesToPaise("12.345")).toThrow(MoneyValidationError);
    expect(() => parseRupeesToPaise("abc")).toThrow(MoneyValidationError);
    expect(() => parseRupeesToPaise("12..34")).toThrow(MoneyValidationError);
  });

  it("rejects non-integer numbers when converting to paise bigint", () => {
    expect(toPaiseBigInt(154450)).toBe(154450n);
    expect(() => toPaiseBigInt(1544.5)).toThrow(MoneyValidationError);
    expect(() => toPaiseBigInt(Number.NaN)).toThrow(MoneyValidationError);
  });

  it("formats Indian numbering system currency accurately", () => {
    expect(formatInrFromPaise(0n)).toBe("₹0.00");
    expect(formatInrFromPaise(18500n)).toBe("₹185.00");
    expect(formatInrFromPaise(154450n)).toBe("₹1,544.50");
    expect(formatInrFromPaise(11248000n)).toBe("₹1,12,480.00");
    expect(formatInrFromPaise(-18500n)).toBe("-₹185.00");
    expect(formatInrFromPaise(462000n, { showPositiveSign: true, includePaise: false })).toBe(
      "+₹4,620"
    );
  });

  it("converts paise to decimal string and sums accurately", () => {
    expect(paiseToDecimalString(105n)).toBe("1.05");
    expect(paiseToDecimalString(-50n)).toBe("-0.50");
    expect(sumPaise([1999n, 1001n, 2500n])).toBe(5500n);
    expect(paiseToSafeNumber(11248000n)).toBe(11248000);
    expect(assertPositivePaise(1n)).toBe(1n);
    expect(() => assertPositivePaise(0n)).toThrow(MoneyValidationError);
    expect(assertNonNegativePaise(0n)).toBe(0n);
    expect(() => assertNonNegativePaise(-1n)).toThrow(MoneyValidationError);
  });
});
