import { z } from "zod";
import { integerPaiseSchema, rupeeStringToPaiseSchema } from "./common";

const nullableDateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Cutoff date must be in YYYY-MM-DD format.")
  .nullable()
  .optional();

const accountOpeningBalanceEntrySchema = z
  .object({
    openingBalanceRupees: rupeeStringToPaiseSchema.nullable().optional(),
    openingBalancePaise: integerPaiseSchema.nullable().optional(),
    realBalanceRupees: rupeeStringToPaiseSchema.nullable().optional(),
    realBalancePaise: integerPaiseSchema.nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.openingBalanceRupees != null &&
      data.openingBalancePaise != null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either openingBalanceRupees or openingBalancePaise, not both.",
      });
    }
    if (data.realBalanceRupees != null && data.realBalancePaise != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either realBalanceRupees or realBalancePaise, not both.",
      });
    }
  });

export const openingBalanceConfigSchema = z
  .object({
    cutoffDate: nullableDateStringSchema,
    notes: z.string().optional(),
    accounts: z.record(z.string(), accountOpeningBalanceEntrySchema).default({}),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.cutoffDate === undefined &&
      Object.keys(data.accounts).length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide cutoffDate or account balances.",
      });
    }
  });

export type OpeningBalanceConfigInput = z.input<typeof openingBalanceConfigSchema>;
export type ParsedOpeningBalanceConfig = z.output<typeof openingBalanceConfigSchema>;
