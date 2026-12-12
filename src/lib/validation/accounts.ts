import { z } from "zod";
import { integerPaiseSchema, rupeeStringToPaiseSchema } from "./common";

export const accountTypeSchema = z.enum(["BANK", "CASH", "WALLET", "TELECOM"]);

export const createAccountSchema = z
  .object({
    name: z.string().trim().min(1, "Account name is required.").max(60),
    type: accountTypeSchema,
    subtitle: z.string().trim().max(80).nullable().optional(),
    openingBalancePaise: integerPaiseSchema.optional(),
    openingBalanceRupees: rupeeStringToPaiseSchema.optional(),
    countsAsSpendable: z.boolean().optional().default(true),
  })
  .superRefine((data, ctx) => {
    if (
      data.openingBalancePaise !== undefined &&
      data.openingBalanceRupees !== undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either openingBalancePaise or openingBalanceRupees, not both.",
      });
    }
  })
  .transform((data) => ({
    name: data.name,
    type: data.type,
    subtitle: data.subtitle ?? null,
    openingBalancePaise: data.openingBalancePaise ?? data.openingBalanceRupees ?? 0n,
    countsAsSpendable: data.countsAsSpendable,
  }));

export const updateAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    type: accountTypeSchema.optional(),
    subtitle: z.string().trim().max(80).nullable().optional(),
    openingBalancePaise: integerPaiseSchema.optional(),
    openingBalanceRupees: rupeeStringToPaiseSchema.optional(),
    countsAsSpendable: z.boolean().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.openingBalancePaise !== undefined &&
      data.openingBalanceRupees !== undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either openingBalancePaise or openingBalanceRupees, not both.",
      });
    }
    if (!Object.values(data).some((v) => v !== undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide at least one account field to update.",
      });
    }
  });

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
