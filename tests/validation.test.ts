import { describe, expect, it } from "vitest";
import { loginRequestSchema } from "@/lib/validation/auth";
import {
  integerPaiseSchema,
  paginationQuerySchema,
  positivePaiseSchema,
  rupeeStringToPaiseSchema,
} from "@/lib/validation/common";

describe("Zod validation schemas", () => {
  it("accepts integer paise and rejects floats", () => {
    expect(integerPaiseSchema.parse(2500)).toBe(2500n);
    expect(integerPaiseSchema.parse(2500n)).toBe(2500n);
    expect(integerPaiseSchema.safeParse(25.5).success).toBe(false);
  });

  it("enforces strictly positive paise", () => {
    expect(positivePaiseSchema.parse(100)).toBe(100n);
    expect(positivePaiseSchema.safeParse(0).success).toBe(false);
    expect(positivePaiseSchema.safeParse(-50).success).toBe(false);
  });

  it("parses rupee strings into bigint paise", () => {
    expect(rupeeStringToPaiseSchema.parse("₹1,544.50")).toBe(154450n);
    expect(rupeeStringToPaiseSchema.safeParse("12.999").success).toBe(false);
    expect(rupeeStringToPaiseSchema.safeParse("").success).toBe(false);
  });

  it("validates login payloads for web clients only and rejects mobile", () => {
    const defaultPayload = loginRequestSchema.parse({ passphrase: "my-secret-passphrase" });
    expect(defaultPayload.clientType).toBe("web");

    const explicitWebPayload = loginRequestSchema.parse({
      passphrase: "my-secret-passphrase",
      clientType: "web",
    });
    expect(explicitWebPayload.clientType).toBe("web");

    expect(
      loginRequestSchema.safeParse({
        passphrase: "my-secret-passphrase",
        clientType: "mobile",
      }).success
    ).toBe(false);
    expect(loginRequestSchema.safeParse({ passphrase: "" }).success).toBe(false);
    expect(
      loginRequestSchema.safeParse({ passphrase: "ok", clientType: "desktop" }).success
    ).toBe(false);
  });

  it("validates pagination query defaults and bounds", () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: 25, cursor: undefined });
    expect(paginationQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  });
});
