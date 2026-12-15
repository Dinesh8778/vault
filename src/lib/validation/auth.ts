import { z } from "zod";
import { mobileRefreshTokenPattern } from "@/lib/auth/mobile-tokens";

export const loginRequestSchema = z.object({
  passphrase: z.string().min(1, "Enter your passphrase to unlock VAULT.").max(256),
  clientType: z.enum(["web", "mobile"]).default("web"),
});

export const mobileRefreshRequestSchema = z.object({
  refreshToken: z.string().length(47).regex(mobileRefreshTokenPattern, "Invalid refresh token format."),
});

export type LoginRequestInput = z.infer<typeof loginRequestSchema>;
