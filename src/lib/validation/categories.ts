import { z } from "zod";

export const categoryKindSchema = z.enum(["EXPENSE", "INCOME", "BOTH"]);

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, "Category name is required.").max(60),
  kind: categoryKindSchema,
  parentId: z.string().trim().min(1).nullable().optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1, "Category name is required.").max(60).optional(),
  kind: categoryKindSchema.optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
