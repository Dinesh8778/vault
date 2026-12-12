import type { ButtonHTMLAttributes, ReactNode } from "react";
import { MaterialIcon } from "./MaterialIcon";

export type ButtonVariant = "primary" | "secondary" | "tertiary" | "destructive" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  leadingIcon?: string;
  trailingIcon?: string;
  children?: ReactNode;
}

const BASE_CLASSES =
  "inline-flex items-center justify-center gap-sm font-body text-label-md rounded transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2 disabled:cursor-not-allowed";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-primary text-on-primary font-semibold px-lg py-md min-h-[44px] hover:bg-primary-dark active:scale-[0.99] disabled:bg-surface-raised disabled:text-text-muted disabled:border disabled:border-border disabled:active:scale-100",
  secondary:
    "bg-surface-raised text-on-surface-raised border border-border px-lg py-md min-h-[44px] hover:bg-surface-hover disabled:text-text-muted disabled:opacity-60",
  tertiary:
    "bg-transparent text-text-secondary px-md py-sm min-h-[44px] hover:bg-surface-hover hover:text-on-surface disabled:text-text-muted",
  destructive:
    "bg-negative-tint text-on-negative-tint border border-border px-lg py-md min-h-[44px] hover:bg-negative hover:text-on-negative disabled:opacity-60",
  icon:
    "w-[44px] h-[44px] bg-surface-raised border border-border text-text-secondary hover:text-on-surface hover:bg-surface-hover disabled:text-text-muted",
};

export function Button({
  variant = "primary",
  leadingIcon,
  trailingIcon,
  children,
  className = "",
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`${BASE_CLASSES} ${VARIANT_CLASSES[variant]} ${className}`.trim()}
      {...rest}
    >
      {leadingIcon ? <MaterialIcon name={leadingIcon} size={18} /> : null}
      {children}
      {trailingIcon ? <MaterialIcon name={trailingIcon} size={18} /> : null}
    </button>
  );
}
