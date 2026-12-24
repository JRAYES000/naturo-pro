import { Link, useLocation } from "wouter";
import { ArrowLeft } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { DOMAIN_TONES, toneForRoute } from "@/components/SubNav";

interface PageHeaderProps {
  /** Titre de la page (obligatoire). */
  title: string;
  /** Sous-titre optionnel, sous le titre. */
  subtitle?: ReactNode;
  /** Pastille d'icône optionnelle à gauche du titre. */
  icon?: LucideIcon;
  /** Lien de retour optionnel (flèche + libellé) au-dessus du titre. */
  backTo?: { href: string; label: string };
  /** Actions à droite (boutons…). */
  actions?: ReactNode;
}

/**
 * En-tête de page unifié pour l'app authentifiée.
 * Centralise le bloc titre + sous-titre + retour + actions
 * (auparavant réinventé sur chaque page).
 */
export function PageHeader({ title, subtitle, icon: Icon, backTo, actions }: PageHeaderProps) {
  // Teinte de domaine dérivée de la route — colore la pastille d'icône sans
  // qu'aucune page n'ait à passer de prop.
  const [location] = useLocation();
  const tone = DOMAIN_TONES[toneForRoute(location)];
  useEffect(() => { document.title = `${title} · Naturo Pro`; }, [title]);
  return (
    <div className="mb-6">
      {backTo && (
        <Link
          href={backTo.href}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-primary transition-colors mb-3 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11 tactile:mb-1"
          data-testid="page-back"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {backTo.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex items-center gap-3 min-w-0">
          {Icon && (
            <span className={`hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tone.chip}`}>
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
          )}
          <div className="min-w-0">
            {/* Poids et interlettrage viennent de la règle h1 du thème : un seul endroit. */}
            <h1 className="text-2xl lg:text-3xl leading-tight [overflow-wrap:anywhere]">
              {title}
            </h1>
            {subtitle && <p className="text-muted-foreground text-sm mt-1.5 max-w-[65ch]">{subtitle}</p>}
          </div>
        </div>
        {/* Sur téléphone, les actions prennent la ligne et passent dessous au lieu de sortir de l'écran. */}
        {actions && <div className="page-actions flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
      </div>
    </div>
  );
}
