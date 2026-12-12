import { z } from "zod";
import {
  nonNegativePaiseSchema,
  positivePaiseSchema,
  rupeeStringToPaiseSchema,
} from "./common";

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
    .transform((val) =>
      val === undefined ? undefined : val && val.length > 0 ? val : null
    );

const extraJsonSchema = z.record(z.string(), z.unknown()).nullable().optional();

const customShareItemSchema = z
  .object({
    personId: z.string().trim().min(1, "Person is required."),
    amountPaise: positivePaiseSchema.optional(),
    amountRupees: rupeeStringToPaiseSchema.optional(),
  })
  .superRefine((item, ctx) => {
    if (item.amountPaise !== undefined && item.amountRupees !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either amountPaise or amountRupees for each share.",
      });
    }
    const resolved = item.amountPaise ?? item.amountRupees;
    if (resolved === undefined || resolved <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Share amount must be greater than ₹0.00.",
      });
    }
  })
  .transform((item) => ({
    personId: item.personId,
    amountPaise: (item.amountPaise ?? item.amountRupees)!,
  }));

export const transactionListQuerySchema = z.object({
  month: monthParamSchema.optional(),
  type: transactionTypeSchema.optional(),
  accountId: z.string().trim().min(1).optional(),
  categoryId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(25),
  cursor: z.string().trim().min(1).optional(),
});

export const createTransactionSchema = z
  .object({
    type: transactionTypeSchema,
    occurredAt: occurredAtSchema,
    accountId: nullableShortString(64),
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
    isShared: z.boolean().default(false),
    includeSelf: z.boolean().default(true),
    splitMode: z.enum(["EQUAL", "CUSTOM"]).optional(),
    mySharePaise: nonNegativePaiseSchema.nullable().optional(),
    myShareRupees: rupeeStringToPaiseSchema.nullable().optional(),
    participantIds: z.array(z.string().trim().min(1)).optional(),
    shares: z.array(customShareItemSchema).optional(),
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

    if (data.mySharePaise != null && data.myShareRupees != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either mySharePaise or myShareRupees, not both.",
      });
    }

    if (data.type === "TRANSFER") {
      if (!data.accountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountId"],
          message: "Source account is required for transfers.",
        });
      }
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
      if (data.isShared || data.paidByPersonId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Transfers cannot be shared expenses or paid by another person.",
        });
      }
    } else if (data.type === "INCOME") {
      if (!data.accountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountId"],
          message: "Account is required for income.",
        });
      }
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
          message: "Category is required for income.",
        });
      }
      if (data.isShared || data.paidByPersonId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Income transactions cannot be marked as shared expenses.",
        });
      }
    } else {
      // EXPENSE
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
          message: "Category is required for expenses.",
        });
      }
      if (data.paidByPersonId) {
        if (data.accountId) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["accountId"],
            message: "Account must be empty when another person paid.",
          });
        }
      } else if (!data.accountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountId"],
          message: "Select an account or choose who paid.",
        });
      }
    }
  })
  .transform((data) => ({
    type: data.type,
    occurredAt: data.occurredAt,
    accountId: data.accountId ?? null,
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
    isShared: data.isShared || Boolean(data.paidByPersonId),
    includeSelf: data.includeSelf,
    splitMode: data.splitMode ?? (data.shares ? "CUSTOM" : "EQUAL"),
    mySharePaise: data.mySharePaise ?? data.myShareRupees ?? null,
    participantIds: data.participantIds ?? [],
    shares: data.shares ?? [],
  }));

export const updateTransactionSchema = z
  .object({
    type: transactionTypeSchema.optional(),
    occurredAt: occurredAtSchema.optional(),
    accountId: nullableShortString(64),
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
    isShared: z.boolean().optional(),
    includeSelf: z.boolean().optional(),
    splitMode: z.enum(["EQUAL", "CUSTOM"]).optional(),
    mySharePaise: nonNegativePaiseSchema.nullable().optional(),
    myShareRupees: rupeeStringToPaiseSchema.nullable().optional(),
    participantIds: z.array(z.string().trim().min(1)).optional(),
    shares: z.array(customShareItemSchema).optional(),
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
    if (data.mySharePaise != null && data.myShareRupees != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either mySharePaise or myShareRupees, not both.",
      });
    }
    if (!Object.values(data).some((v) => v !== undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide at least one transaction field to update.",
      });
    }
  });

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type TransactionListQuery = z.infer<typeof transactionListQuerySchema>;
