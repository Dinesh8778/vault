import { z } from "zod";
import { integerPaiseSchema, rupeeStringToPaiseSchema } from "./common";

const adjustmentDateSchema = z
  .string()
  .trim()
  .min(1, "Adjustment date is required.")
  .transform((val, ctx) => {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(val)
      ? new Date(`${val}T12:00:00.000Z`)
      : new Date(val);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid date.",
      });
      return z.NEVER;
    }
    return parsed;
  });

export const createAccountAdjustmentSchema = z
  .object({
    mode: z.enum(["DIRECT_DELTA", "MATCH_REAL_BALANCE"]).default("DIRECT_DELTA"),
    amountPaise: integerPaiseSchema.optional(),
    amountRupees: rupeeStringToPaiseSchema.optional(),
    targetRealBalancePaise: integerPaiseSchema.optional(),
    targetRealBalanceRupees: rupeeStringToPaiseSchema.optional(),
    note: z
      .string()
      .trim()
      .min(1, "A reconciliation note is required for every adjustment.")
      .max(500),
    occurredAt: adjustmentDateSchema,
  })
  .superRefine((data, ctx) => {
    if (data.mode === "DIRECT_DELTA") {
      if (data.amountPaise !== undefined && data.amountRupees !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Provide either amountPaise or amountRupees.",
        });
      }
      const delta = data.amountPaise ?? data.amountRupees;
      if (delta === undefined || delta === 0n) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["amountRupees"],
          message: "Adjustment amount must be non-zero.",
        });
      }
    } else {
      if (
        data.targetRealBalancePaise !== undefined &&
        data.targetRealBalanceRupees !== undefined
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Provide either targetRealBalancePaise or targetRealBalanceRupees.",
        });
      }
      const target = data.targetRealBalancePaise ?? data.targetRealBalanceRupees;
      if (target === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["targetRealBalanceRupees"],
          message: "Target real balance is required.",
        });
      }
    }
  });

export type CreateAccountAdjustmentInput = z.infer<
  typeof createAccountAdjustmentSchema
>;
