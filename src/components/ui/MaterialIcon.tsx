import type { HTMLAttributes } from "react";

export interface MaterialIconProps extends HTMLAttributes<HTMLSpanElement> {
  name: string;
  size?: 14 | 16 | 18 | 20 | 22 | 24;
}

const SIZE_CLASSES: Record<NonNullable<MaterialIconProps["size"]>, string> = {
  14: "text-[14px]",
  16: "text-[16px]",
  18: "text-[18px]",
  20: "text-[20px]",
  22: "text-[22px]",
  24: "text-[24px]",
};

export function MaterialIcon({
  name,
  size = 18,
  className = "",
  ...rest
}: MaterialIconProps) {
  return (
    <span
      aria-hidden="true"
      className={`material-symbols-outlined ${SIZE_CLASSES[size]} ${className}`.trim()}
      {...rest}
    >
      {name}
    </span>
  );
}
