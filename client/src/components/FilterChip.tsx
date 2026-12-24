import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface FilterChipProps {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  /** Nombre d'éléments que le filtre garde. */
  count?: number;
  title?: string;
  className?: string;
  testid?: string;
}

/** Filtre qui s'allume et s'éteint au-dessus d'une liste. À ranger dans un `role="group"` nommé. */
export function FilterChip({ active, onClick, children, count, title, className, testid }: FilterChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-2.5 py-1 text-sm transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11",
        active ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary hover:text-primary",
        className,
      )}
      data-testid={testid}
    >
      {children}
      {count !== undefined && <span className={cn("text-xs tabular-nums", !active && "text-muted-foreground")}>{count}</span>}
    </button>
  );
}
