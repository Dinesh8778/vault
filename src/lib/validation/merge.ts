import { z } from "zod";
import { parseRupeesToPaise } from "@/lib/money";

export const resolveMergeReviewSchema = z
  .object({
    action: z.enum(["MERGE_INTO_TRANSACTION", "DISMISS", "CREATE_NEW"]),
    targetTransactionId: z.string().trim().min(1).nullable().optional(),
    applySharePlan: z.boolean().optional().default(true),
    resolutionNote: z.string().trim().max(500).nullable().optional(),
    createPayload: z
      .object({
        type: z.enum(["EXPENSE", "INCOME"]),
        accountId: z.string().trim().min(1),
        categoryId: z.string().trim().min(1).nullable().optional(),
        subcategoryId: z.string().trim().min(1).nullable().optional(),
        occurredAt: z.string().trim().min(1),
        amountRupees: z.string().trim().min(1),
        note: z.string().trim().max(500).nullable().optional(),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "MERGE_INTO_TRANSACTION" && !data.targetTransactionId) {
      ctx.addIssue({
        code: "custom",
        path: ["targetTransactionId"],
        message: "Select an existing transaction to merge into.",
      });
    }
    if (data.action === "CREATE_NEW") {
      if (!data.createPayload) {
        ctx.addIssue({
          code: "custom",
          path: ["createPayload"],
          message: "Transaction details are required to create a missing transaction.",
        });
      } else {
        try {
          const p = parseRupeesToPaise(data.createPayload.amountRupees);
          if (p <= 0n) {
            ctx.addIssue({
              code: "custom",
              path: ["createPayload", "amountRupees"],
              message: "Amount must be greater than ₹0.00.",
            });
          }
        } catch {
          ctx.addIssue({
            code: "custom",
            path: ["createPayload", "amountRupees"],
            message: "Enter a valid INR amount.",
          });
        }
      }
    }
  });
