import { z } from "zod";
import { positivePaiseSchema, rupeeStringToPaiseSchema } from "./common";

export const settlementDirectionSchema = z.enum(["RECEIVED", "PAID"]);
export const settlementPaymentMethodSchema = z.enum(["CASH", "UPI"]);
export const settlementScopeSchema = z.enum(["ALL", "LAUNDRY"]);

const occurredAtSchema = z
  .string()
  .trim()
  .min(1, "Date is required.")
  .transform((val, ctx) => {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(val)
      ? new Date(`${val}T12:00:00.000Z`)
      : new Date(val);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid settlement date.",
      });
      return z.NEVER;
    }
    return parsed;
  });

export const createSettlementSchema = z
  .object({
    personId: z.string().trim().min(1, "Person is required."),
    direction: settlementDirectionSchema,
    accountId: z.string().trim().min(1, "Account is required."),
    paymentMethod: settlementPaymentMethodSchema.optional(),
    scope: settlementScopeSchema.optional().default("ALL"),
    amountPaise: positivePaiseSchema.optional(),
    amountRupees: rupeeStringToPaiseSchema.optional(),
    occurredAt: occurredAtSchema,
    note: z
      .string()
      .trim()
      .max(300)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .superRefine((data, ctx) => {
    if (data.amountPaise !== undefined && data.amountRupees !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either amountPaise or amountRupees, not both.",
      });
    }
    const resolved = data.amountPaise ?? data.amountRupees;
    if (resolved === undefined || resolved <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amountRupees"],
        message: "Settlement amount must be greater than ₹0.00.",
      });
    }
  })
  .transform((data) => ({
    personId: data.personId,
    direction: data.direction,
    accountId: data.accountId,
    paymentMethod: data.paymentMethod,
    scope: data.scope ?? "ALL",
    amountPaise: (data.amountPaise ?? data.amountRupees)!,
    occurredAt: data.occurredAt,
    note: data.note ?? null,
  }));

export type CreateSettlementInput = z.infer<typeof createSettlementSchema>;
