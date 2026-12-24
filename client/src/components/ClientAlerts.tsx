import { AlertTriangle } from "lucide-react";
import type { Client } from "@shared/schema";

const ITEMS = [["allergies", "Allergies"], ["currentTreatments", "Traitements en cours"], ["penseBete", "Pense-bête"]] as const;

/**
 * « À savoir » : ce que la praticienne a noté elle-même, dans ses mots, à relire avant de conseiller.
 * Rien n'est interprété ni déduit, et rien de ce bloc ne part à la cliente. Vide, il ne s'affiche pas.
 * `narrow` : colonne étroite à partir de `xl`, le texte passe sous son libellé.
 */
export function ClientAlerts({ client, narrow, className = "" }: { client: Client | null | undefined; narrow?: boolean; className?: string }) {
  const items = client ? ITEMS.filter(([key]) => client[key]?.trim()) : [];
  if (!client || items.length === 0) return null;
  return (
    <section className={`rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100 ${className}`} aria-label="À savoir sur cette cliente" data-testid="client-alerts">
      <p className="mb-1.5 flex items-center gap-2 font-bold">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> À savoir
      </p>
      <dl className="space-y-1.5">
        {items.map(([key, label]) => (
          <div key={key} className={`sm:flex sm:gap-2 ${narrow ? "xl:block" : ""}`}>
            <dt className="shrink-0 font-semibold sm:w-44">{label}</dt>
            <dd className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{client[key]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
