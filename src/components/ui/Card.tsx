import type { ReactNode } from "react";
import { MaterialIcon } from "./MaterialIcon";

export interface CardProps {
  children: ReactNode;
  className?: string;
}

export function Card({ children, className = "" }: CardProps) {
  return (
    <article
      className={`bg-surface border border-border rounded-lg p-xl flex flex-col gap-md ${className}`.trim()}
    >
      {children}
    </article>
  );
}

export interface AccountInteractiveCardProps {
  name: string;
  subtitle: string;
  amountDisplay: string;
  icon: string;
  className?: string;
}

export function AccountInteractiveCard({
  name,
  subtitle,
  amountDisplay,
  icon,
  className = "",
}: AccountInteractiveCardProps) {
  return (
    <div
      className={`bg-surface border border-border rounded-lg p-lg flex items-center justify-between gap-md hover:bg-surface-raised transition-colors duration-state-change ${className}`.trim()}
    >
      <div className="flex items-center gap-md min-w-0">
        <span className="w-10 h-10 shrink-0 rounded bg-surface-raised border border-border flex items-center justify-center text-strong-accent">
          <MaterialIcon name={icon} size={20} />
        </span>
        <div className="flex flex-col min-w-0">
          <h3 className="font-title text-title-md text-on-surface truncate">{name}</h3>
          <p className="font-body text-body-sm text-text-secondary truncate">{subtitle}</p>
        </div>
      </div>
      <span className="font-mono text-mono-md text-on-surface tabular-nums shrink-0">
        {amountDisplay}
      </span>
    </div>
  );
}
