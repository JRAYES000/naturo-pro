/**
 * Bande de chiffres-clés.
 *
 * Quatre cartes identiques « icône + libellé en majuscules + gros nombre » est le
 * gabarit générique par excellence. Ici : un seul contour, des filets internes,
 * pas d'icône décorative. La lecture se fait en ligne, pas objet par objet.
 *
 * Les filets viennent d'un `gap-px` sur fond `border` — robuste quelle que soit
 * la façon dont la grille se replie, contrairement à `divide-x`. Sur deux colonnes, une
 * dernière cellule impaire prend toute la ligne : pas de case vide de la couleur du filet.
 */
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function StatBand({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded-lg border border-card-border bg-border",
        "[&>:last-child:nth-child(odd)]:col-span-2 lg:[&>:last-child:nth-child(odd)]:col-span-1",
        className,
      )}
    >
      {children}
    </div>
  );
}

interface StatCellProps {
  label: string;
  value: ReactNode;
  /** Ligne de précision sous le chiffre (« 3 factures payées »). */
  sub?: ReactNode;
  /** Classe de couleur du chiffre, pour un statut (montant en attente…). */
  valueClassName?: string;
  testid?: string;
}

export function StatCell({ label, value, sub, valueClassName = "text-heading", testid }: StatCellProps) {
  return (
    <div className="bg-card px-3 py-3.5 sm:px-4" data-testid={testid}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${valueClassName}`}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  );
}

/** Cellule de chargement, aux mêmes dimensions qu'une StatCell remplie. */
export function StatCellSkeleton() {
  return (
    <div className="bg-card px-3 py-3.5 sm:px-4">
      <Skeleton className="h-3 w-24 max-w-full rounded-sm" />
      <Skeleton className="mt-2 h-7 w-28 max-w-full rounded-sm" />
    </div>
  );
}
