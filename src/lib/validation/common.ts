import { z } from "zod";
import { parseRupeesToPaise } from "@/lib/money";

/**
 * Validates integer paise directly (safe integer or bigint, never floating-point).
 */
export const integerPaiseSchema = z
  .union([z.bigint(), z.number().int().safe()])
  .transform((val) => BigInt(val));

/**
 * Validates strictly positive integer paise (> 0).
 */
export const positivePaiseSchema = integerPaiseSchema.refine((val) => val > 0n, {
  message: "Amount must be greater than 0 paise.",
});

/**
 * Validates non-negative integer paise (>= 0).
 */
export const nonNegativePaiseSchema = integerPaiseSchema.refine((val) => val >= 0n, {
  message: "Amount cannot be negative.",
});

/**
 * Parses a decimal rupee input string (up to 2 decimal places) into exact integer paise (`bigint`).
 */
export const rupeeStringToPaiseSchema = z
  .string()
  .trim()
  .min(1, "Amount is required.")
  .transform((val, ctx) => {
    try {
      return parseRupeesToPaise(val);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: error instanceof Error ? error.message : "Invalid rupee amount.",
      });
      return z.NEVER;
    }
  });

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).optional(),
});

export const isoDateQuerySchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

export type ApiErrorPayload = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};
