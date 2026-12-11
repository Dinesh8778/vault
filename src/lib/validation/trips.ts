import { z } from "zod";

export const createTripSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Trip name is required.")
    .max(120, "Trip name must be 120 characters or fewer."),
});

export type CreateTripInput = z.infer<typeof createTripSchema>;
