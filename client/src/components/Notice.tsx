import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TONES = {
  info: { icon: Info, className: "border-primary/25 bg-accent/10 text-heading" },
  success: {
    icon: CheckCircle2,
    className: "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-100",
  },
  warning: {
    icon: AlertTriangle,
    className: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100",
  },
  danger: {
    icon: AlertTriangle,
    className: "border-red-300 bg-red-50 text-red-950 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-100",
  },
};

interface NoticeProps {
  tone?: keyof typeof TONES;
  /** À la place de l'icône du ton. */
  icon?: LucideIcon;
  /** Travail en cours : l'icône tourne et le message est annoncé. */
  spin?: boolean;
  title?: ReactNode;
  children?: ReactNode;
  /** Un ou deux boutons : à droite du message ; dessous et sur toute la largeur au téléphone. */
  action?: ReactNode;
  role?: "status" | "alert";
  className?: string;
  testid?: string;
}

/** Message posé dans une page : ce qui se passe, et quoi faire. Un seul gabarit pour tous les écrans. */
export function Notice({ tone = "info", icon, spin = false, title, children, action, role, className, testid }: NoticeProps) {
  const Icon = icon ?? TONES[tone].icon;
  return (
    <div
      role={role ?? (spin ? "status" : undefined)}
      className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3 text-sm", TONES[tone].className, className)}
      data-testid={testid}
    >
      <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-2.5">
        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", spin && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          {title && <p className="font-bold">{title}</p>}
          {children && <div className={title ? undefined : "font-semibold"}>{children}</div>}
        </div>
      </div>
      {action && <div className="flex w-full gap-2 sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">{action}</div>}
    </div>
  );
}
