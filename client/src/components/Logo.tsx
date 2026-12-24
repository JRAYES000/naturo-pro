import { cn } from "@/lib/utils";

export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden="true">
        <circle cx="16" cy="16" r="15" fill="#186749" />
        <path d="M16 7c-4 5-4 10 0 14 4-4 4-9 0-14z" fill="#17EC9B" />
        <path d="M16 7v18" stroke="#FAF8F4" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <span className="font-bold tracking-tight text-lg text-[#186749] dark:text-foreground">
        Naturo<span className="text-[#17EC9B]">Pro</span>
      </span>
    </div>
  );
}
