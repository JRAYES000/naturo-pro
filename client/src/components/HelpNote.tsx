/**
 * HelpNote — encart d'aide repliable, à destination des praticiennes peu à
 * l'aise avec l'informatique.
 *
 * Affiché en haut d'une page, fermé par défaut (le contenu réel passe en
 * premier), dépliable via le chevron.
 * Le contenu (children) utilise du HTML simple : <p>, <strong>, <code>,
 * <ul>/<li>, <ol>/<li>. La mise en forme est appliquée automatiquement par les
 * sélecteurs Tailwind ci-dessous — pas besoin de styler chaque balise.
 *
 * Pas de persistance (localStorage interdit côté client) : l'état d'ouverture
 * est local au composant et se réinitialise à chaque visite.
 */

import { useId, useState, type ReactNode } from "react";
import { HelpCircle, ChevronDown, Lightbulb, AlertTriangle } from "lucide-react";

interface HelpNoteProps {
  /** Titre affiché dans l'en-tête cliquable. */
  title?: string;
  /** Ouvert au chargement de la page (fermé par défaut). */
  defaultOpen?: boolean;
  children: ReactNode;
}

export function HelpNote({
  title = "À quoi sert cette page ?",
  defaultOpen = false,
  children,
}: HelpNoteProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <section className="mb-6 rounded-lg border border-card-border bg-primary/[0.03]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={contentId}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-left text-sm font-semibold text-foreground transition-colors hover:bg-primary/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="button-toggle-help"
      >
        <span className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          {title}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          id={contentId}
          className={
            "max-w-[75ch] space-y-4 px-4 pb-4 pt-1 text-sm text-muted-foreground " +
            "[&_strong]:font-semibold [&_strong]:text-foreground " +
            "[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:text-xs [&_code]:text-foreground " +
            // ponytail: les <li> portaient un emoji faute de marqueur de liste ici.
            "[&_ul]:space-y-1.5 [&_ul]:list-disc [&_ul]:list-outside [&_ul]:pl-5 [&_ul_li]:marker:text-primary/50 " +
            "[&_ol]:list-outside [&_ol]:pl-5 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol_li]:marker:text-primary/50 [&_ol_li]:marker:font-semibold"
          }
        >
          {children}
        </div>
      )}
    </section>
  );
}

/**
 * Conseil et avertissement — un seul système d'icônes (lucide) pour toute l'app.
 * Ces deux encarts remplacent les emoji qui servaient d'icônes dans le texte.
 */
export function HelpTip({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 text-xs">
      <Lightbulb className="h-4 w-4 shrink-0 mt-px text-primary" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export function HelpWarn({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 text-xs">
      <AlertTriangle className="h-4 w-4 shrink-0 mt-px text-destructive" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
