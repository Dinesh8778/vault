import type { ReactNode } from "react";

export type BadgeVariant = "success" | "warning" | "info" | "error" | "neutral";

export interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  success: "bg-positive-tint text-on-positive-tint",
  warning: "bg-warning-tint text-on-warning-tint",
  info: "bg-info-tint text-on-info-tint",
  error: "bg-negative-tint text-on-negative-tint",
  neutral: "bg-surface-raised text-text-secondary border border-border",
};

export function Badge({
  variant = "neutral",
  children,
  className = "",
}: BadgeProps) {
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-xs px-sm py-xs rounded-sm font-label text-label-xs uppercase ${VARIANT_CLASSES[variant]} ${className}`.trim()}
    >
      {children}
    </span>
  );
}
