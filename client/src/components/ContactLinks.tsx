import { Mail, Phone } from "lucide-react";
import { useCopy } from "@/hooks/use-copy";
import { cn } from "@/lib/utils";

interface ContactLinksProps {
  client: { id: number; email?: string | null; phone?: string | null };
  /** Deux boutons ronds « Appeler » et « Écrire », pour les listes au téléphone. */
  icons?: boolean;
  className?: string;
}

export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

/** E-mail et téléphone d'une cliente : un appui écrit ou appelle, Alt+clic copie. */
export function ContactLinks({ client: c, icons, className }: ContactLinksProps) {
  const copy = useCopy();
  if (!c.email && !c.phone) return icons ? null : <span className="text-sm text-muted-foreground">Pas de coordonnées</span>;
  const onAlt = (e: React.MouseEvent, value: string) => {
    if (!e.altKey) return;
    e.preventDefault();
    void copy(value, "Copié", value);
  };
  const link = icons
    ? "flex h-11 w-11 items-center justify-center rounded-md border border-border text-primary hover:bg-secondary"
    : "inline-flex min-w-0 max-w-full items-center gap-2 text-sm text-muted-foreground hover:text-primary tactile:min-h-11";
  const icon = icons ? "h-4 w-4 shrink-0" : "h-3.5 w-3.5 shrink-0";
  return (
    <div className={cn(icons ? "flex gap-2" : "flex flex-col items-start gap-1", className)} onClick={(e) => e.stopPropagation()}>
      {c.email && (
        <a href={`mailto:${c.email}`} onClick={(e) => onAlt(e, c.email!)} className={cn(link, icons && "order-last")} title="Écrire (Alt+clic : copier)"
          aria-label={icons ? `Écrire à ${c.email}` : undefined} data-testid={`link-email-${c.id}`}>
          <Mail className={icon} aria-hidden="true" /> {!icons && <span className="truncate">{c.email}</span>}
        </a>
      )}
      {c.phone && (
        <a href={telHref(c.phone)} onClick={(e) => onAlt(e, c.phone!)} className={link} title="Appeler (Alt+clic : copier)"
          aria-label={icons ? `Appeler le ${c.phone}` : undefined} data-testid={`link-phone-${c.id}`}>
          <Phone className={icon} aria-hidden="true" /> {!icons && <span className="truncate">{c.phone}</span>}
        </a>
      )}
    </div>
  );
}
