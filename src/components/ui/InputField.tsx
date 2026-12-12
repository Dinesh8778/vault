import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { MaterialIcon } from "./MaterialIcon";

export interface InputFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
  leadingIcon?: string;
  trailingElement?: ReactNode;
  monospace?: boolean;
}

export const InputField = forwardRef<HTMLInputElement, InputFieldProps>(
  function InputField(
    {
      label,
      hint,
      error,
      leadingIcon,
      trailingElement,
      monospace = false,
      id,
      className = "",
      ...rest
    },
    ref
  ) {
    const inputId = id ?? label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const describedById = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;

    const borderClass = error
      ? "border-negative focus:border-negative focus:ring-1 focus:ring-negative"
      : "border-border focus:border-strong-accent focus:ring-1 focus:ring-strong-accent";

    const paddingLeft = leadingIcon ? "pl-2xl" : "px-md";
    const paddingRight = trailingElement ? "pr-2xl" : "pr-md";
    const fontClass = monospace ? "font-mono text-mono-md tabular-nums" : "font-body text-body-md";

    return (
      <label htmlFor={inputId} className="flex flex-col gap-xs w-full">
        <span className="font-label text-label-md text-text-secondary">{label}</span>
        <div className="relative flex items-center">
          {leadingIcon ? (
            <MaterialIcon
              name={leadingIcon}
              size={18}
              className="text-text-muted absolute left-md pointer-events-none"
            />
          ) : null}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={describedById}
            className={`w-full bg-surface-raised border rounded py-md text-on-surface-raised placeholder:text-text-muted focus:outline-none min-h-[44px] ${paddingLeft} ${paddingRight} ${fontClass} ${borderClass} ${className}`.trim()}
            {...rest}
          />
          {trailingElement ? (
            <div className="absolute right-sm flex items-center">{trailingElement}</div>
          ) : null}
        </div>
        {error ? (
          <span
            id={`${inputId}-error`}
            role="alert"
            className="font-body text-body-sm text-negative"
          >
            {error}
          </span>
        ) : hint ? (
          <span id={`${inputId}-hint`} className="font-body text-body-sm text-text-secondary">
            {hint}
          </span>
        ) : null}
      </label>
    );
  }
);
