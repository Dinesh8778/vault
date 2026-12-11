import { z } from "zod";
import { nonNegativePaiseSchema, rupeeStringToPaiseSchema } from "./common";

export const updateVaultSettingsSchema = z
  .object({
    monthlyReservePaise: nonNegativePaiseSchema.optional(),
    monthlyReserveRupees: rupeeStringToPaiseSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.monthlyReservePaise !== undefined &&
      data.monthlyReserveRupees !== undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either monthlyReservePaise or monthlyReserveRupees.",
      });
    }
    if (
      data.monthlyReservePaise === undefined &&
      data.monthlyReserveRupees === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide monthlyReserveRupees or monthlyReservePaise.",
      });
    }
    if (data.monthlyReserveRupees !== undefined && data.monthlyReserveRupees < 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["monthlyReserveRupees"],
        message: "Monthly reserve cannot be negative.",
      });
    }
  })
  .transform((data) => ({
    monthlyReservePaise:
      data.monthlyReservePaise ?? data.monthlyReserveRupees ?? 0n,
  }));

export type UpdateVaultSettingsInput = z.infer<typeof updateVaultSettingsSchema>;
