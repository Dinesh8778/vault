import { z } from "zod";
import { positivePaiseSchema, rupeeStringToPaiseSchema } from "./common";

export const transactionTypeSchema = z.enum(["EXPENSE", "INCOME", "TRANSFER"]);

export const monthParamSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must be in YYYY-MM format.");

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
        message: "Invalid transaction date.",
      });
      return z.NEVER;
    }
    return parsed;
  });

const nullableShortString = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .nullable()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null));

const extraJsonSchema = z.record(z.string(), z.unknown()).nullable().optional();

export const transactionListQuerySchema = z.object({
  month: monthParamSchema.optional(),
  accountId: z.string().trim().min(1).optional(),
  categoryId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  cursor: z.string().trim().min(1).optional(),
});

export const createTransactionSchema = z
  .object({
    type: transactionTypeSchema,
    occurredAt: occurredAtSchema,
    accountId: z.string().trim().min(1, "Source account is required."),
    toAccountId: nullableShortString(64),
    amountPaise: positivePaiseSchema.optional(),
    amountRupees: rupeeStringToPaiseSchema.optional(),
    categoryId: nullableShortString(64),
    subcategoryId: nullableShortString(64),
    note: nullableShortString(500),
    place: nullableShortString(120),
    fromPlace: nullableShortString(120),
    toPlace: nullableShortString(120),
    tripId: nullableShortString(64),
    paidByPersonId: nullableShortString(64),
    extra: extraJsonSchema,
  })
  .superRefine((data, ctx) => {
    const resolvedAmount = data.amountPaise ?? data.amountRupees;
    if (resolvedAmount === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amountRupees"],
        message: "Provide an amount in rupees or paise.",
      });
    } else if (resolvedAmount <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amountRupees"],
        message: "Amount must be greater than ₹0.00.",
      });
    }

    if (data.amountPaise !== undefined && data.amountRupees !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either amountPaise or amountRupees, not both.",
      });
    }

    if (data.type === "TRANSFER") {
      if (!data.toAccountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["toAccountId"],
          message: "Destination account is required for transfers.",
        });
      } else if (data.toAccountId === data.accountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["toAccountId"],
          message: "Source and destination accounts must be different.",
        });
      }

      if (data.categoryId || data.subcategoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["categoryId"],
          message: "Transfers cannot be assigned an income or expense category.",
        });
      }
    } else {
      if (data.toAccountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["toAccountId"],
          message: "Destination account is only allowed on transfers.",
        });
      }
      if (!data.categoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["categoryId"],
          message: "Category is required for expenses and income.",
        });
      }
    }
  })
  .transform((data) => ({
    type: data.type,
    occurredAt: data.occurredAt,
    accountId: data.accountId,
    toAccountId: data.toAccountId ?? null,
    amountPaise: (data.amountPaise ?? data.amountRupees)!,
    categoryId: data.categoryId ?? null,
    subcategoryId: data.subcategoryId ?? null,
    note: data.note ?? null,
    place: data.place ?? null,
    fromPlace: data.fromPlace ?? null,
    toPlace: data.toPlace ?? null,
    tripId: data.tripId ?? null,
    paidByPersonId: data.paidByPersonId ?? null,
    extra: data.extra ?? null,
  }));

export const updateTransactionSchema = z
  .object({
    type: transactionTypeSchema.optional(),
    occurredAt: occurredAtSchema.optional(),
    accountId: z.string().trim().min(1).optional(),
    toAccountId: nullableShortString(64),
    amountPaise: positivePaiseSchema.optional(),
    amountRupees: rupeeStringToPaiseSchema.optional(),
    categoryId: nullableShortString(64),
    subcategoryId: nullableShortString(64),
    note: nullableShortString(500),
    place: nullableShortString(120),
    fromPlace: nullableShortString(120),
    toPlace: nullableShortString(120),
    tripId: nullableShortString(64),
    paidByPersonId: nullableShortString(64),
    extra: extraJsonSchema,
  })
  .superRefine((data, ctx) => {
    if (data.amountPaise !== undefined && data.amountRupees !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either amountPaise or amountRupees, not both.",
      });
    }
    const resolved = data.amountPaise ?? data.amountRupees;
    if (resolved !== undefined && resolved <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amountRupees"],
        message: "Amount must be greater than ₹0.00.",
      });
    }
  });

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type TransactionListQuery = z.infer<typeof transactionListQuerySchema>;
