import { z } from "zod";

export const loginRequestSchema = z.object({
  passphrase: z.string().min(1, "Enter your passphrase to unlock VAULT.").max(256),
  clientType: z.enum(["web", "mobile"]).default("web"),
});

export type LoginRequestInput = z.infer<typeof loginRequestSchema>;
