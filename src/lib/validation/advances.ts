import { z } from "zod";
import { positivePaiseSchema, rupeeStringToPaiseSchema } from "./common";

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
        message: "Invalid date.",
      });
      return z.NEVER;
    }
    return parsed;
  });

export const createAdvanceSchema = z
  .object({
    personId: z.string().trim().min(1, "Select a person."),
    accountId: z.string().trim().min(1, "Select an account."),
    amountPaise: positivePaiseSchema.optional(),
    amountRupees: rupeeStringToPaiseSchema.optional(),
    occurredAt: occurredAtSchema,
    note: z
      .string()
      .trim()
      .max(240)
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
        path: ["amountPaise"],
        message: "Amount must be greater than ₹0.00.",
      });
    }
  })
  .transform((data) => ({
    personId: data.personId,
    accountId: data.accountId,
    amountPaise: (data.amountPaise ?? data.amountRupees)!,
    occurredAt: data.occurredAt,
    note: data.note,
  }));

export const createAdvanceRepaymentSchema = z
  .object({
    personId: z.string().trim().min(1, "Select a person."),
    accountId: z.string().trim().min(1, "Select a receiving account."),
    paymentMethod: z.enum(["CASH", "UPI"]),
    amountPaise: positivePaiseSchema.optional(),
    amountRupees: rupeeStringToPaiseSchema.optional(),
    occurredAt: occurredAtSchema,
    note: z
      .string()
      .trim()
      .max(240)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    allowOverpayment: z.boolean().optional().default(false),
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
        path: ["amountPaise"],
        message: "Repayment amount must be greater than ₹0.00.",
      });
    }
  })
  .transform((data) => ({
    personId: data.personId,
    accountId: data.accountId,
    paymentMethod: data.paymentMethod,
    amountPaise: (data.amountPaise ?? data.amountRupees)!,
    occurredAt: data.occurredAt,
    note: data.note,
    allowOverpayment: data.allowOverpayment,
  }));

export type CreateAdvanceInput = z.infer<typeof createAdvanceSchema>;
export type CreateAdvanceRepaymentInput = z.infer<typeof createAdvanceRepaymentSchema>;
