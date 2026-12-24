import type { ReactNode } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";

interface PractitionerHeaderProps {
  name: string;
  photoUrl?: string | null;
  /** Sa page publique ; sans lien, le nom reste un simple texte. */
  href?: string;
  /** Bouton ou lien à droite. */
  action?: ReactNode;
  /** Largeur du contenu de la page, pour rester aligné avec lui. */
  className?: string;
  /** Faux : ne reste pas en haut de l'écran au téléphone, quand la page y a déjà sa propre barre. */
  stickyOnPhone?: boolean;
}

/** En-tête des pages ouvertes par une cliente : elle doit reconnaître sa praticienne, pas le logiciel. */
export function PractitionerHeader({ name, photoUrl, href, action, className = "max-w-3xl", stickyOnPhone = true }: PractitionerHeaderProps) {
  const identity = (
    <>
      {photoUrl ? (
        <img src={photoUrl} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary font-bold text-primary" aria-hidden="true">
          {name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 truncate font-bold text-heading">{name}</span>
    </>
  );
  const identityClass = "flex min-h-11 min-w-0 items-center gap-3";

  return (
    <header className={cn("top-0 z-30 border-b border-border bg-background", stickyOnPhone ? "sticky" : "sm:sticky")}>
      <div className={cn("mx-auto flex items-center justify-between gap-3 px-4 py-2.5 sm:px-6", className)}>
        {href ? (
          <Link href={href} className={cn(identityClass, "rounded-md hover:text-primary")} data-testid="link-practitioner">
            {identity}
          </Link>
        ) : (
          <div className={identityClass}>{identity}</div>
        )}
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </header>
  );
}
