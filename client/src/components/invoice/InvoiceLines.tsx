import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberField, PriceField } from "@/components/NumberField";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatPrice } from "@/lib/format";
import { lineTotal, NEGATIVE_PRICE, newLine, type DraftLine, type LineKind, type LineProblem } from "@/lib/invoice-draft";

const KIND_LABELS: Record<LineKind, string> = { service: "Prestation", goods: "Produit" };
const COLUMNS = "xl:grid xl:grid-cols-[minmax(0,1fr)_5rem_8rem_7rem_2.75rem] xl:gap-3";

/** Erreur d'un nombre : sous les champs au téléphone, sous toute la ligne à l'ordinateur. */
const UNDER_NUMBERS = "col-span-2 text-sm text-destructive xl:order-last xl:col-span-full";

/** Lignes d'un brouillon. La nature passe sous la désignation, qui garde ainsi la place de se lire. */
export function InvoiceLinesEditor({ lines, onChange, problem }: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  problem: LineProblem | null;
}) {
  const update = (i: number, patch: Partial<DraftLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-3">
      <div className={`hidden text-xs font-bold text-muted-foreground ${COLUMNS}`} aria-hidden="true">
        <div>Désignation</div>
        <div className="text-right">Quantité</div>
        <div className="text-right">Prix unitaire</div>
        <div className="text-right">Total</div>
        <div />
      </div>
      {lines.map((l, i) => {
        const error = problem?.index === i ? problem : null;
        const invalid = (field: LineProblem["field"]) =>
          error?.field === field ? { "aria-invalid": true, "aria-describedby": `line-${i}-error` } : {};
        // Dit dès la frappe : une remise saisie en moins ne s'enregistre pas.
        const negative = (l.unitPriceCents ?? 0) < 0;
        const n = i + 1;
        return (
          <div key={i} className={`border-b pb-3 last:border-0 xl:items-start ${COLUMNS}`} data-testid={`row-item-${i}`}>
            <div className="space-y-2">
              <Input
                id={`line-${i}-description`}
                value={l.description}
                onChange={(e) => update(i, { description: e.target.value })}
                placeholder="Désignation"
                aria-label={`Désignation, ligne ${n}`}
                maxLength={2000}
                {...invalid("description")}
                data-testid={`input-item-description-${i}`}
              />
              <Select value={l.kind} onValueChange={(v) => update(i, { kind: v as LineKind })}>
                <SelectTrigger className="h-8 w-36 text-xs" aria-label={`Nature, ligne ${n}`} data-testid={`select-item-kind-${i}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(KIND_LABELS).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
              {error?.field === "description" && <p id={`line-${i}-error`} role="alert" className="text-sm text-destructive">{error.message}</p>}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3 xl:contents">
              <div>
                <label htmlFor={`line-${i}-quantity`} className="text-xs text-muted-foreground xl:sr-only">Quantité<span className="sr-only">, ligne {n}</span></label>
                <NumberField
                  id={`line-${i}-quantity`}
                  className="text-right"
                  // Deux décimales admises à la frappe : « 1,5 » reste « 1,5 » et le contrôle l'explique, au lieu de devenir 15.
                  decimals={2}
                  value={l.quantity}
                  onValueChange={(quantity) => update(i, { quantity })}
                  {...invalid("quantity")}
                  data-testid={`input-item-qty-${i}`}
                />
              </div>
              <div>
                <label htmlFor={`line-${i}-price`} className="text-xs text-muted-foreground xl:sr-only">Prix unitaire (€)<span className="sr-only">, ligne {n}</span></label>
                <PriceField
                  id={`line-${i}-price`}
                  className="text-right"
                  cents={l.unitPriceCents}
                  onCentsChange={(unitPriceCents) => update(i, { unitPriceCents })}
                  signed
                  placeholder="0,00"
                  {...(negative ? { "aria-invalid": true, "aria-describedby": `line-${i}-negative` } : {})}
                  data-testid={`input-item-price-${i}`}
                />
              </div>
              {error?.field === "quantity" && <p id={`line-${i}-error`} role="alert" className={UNDER_NUMBERS}>{error.message}</p>}
              {negative && (
                <p id={`line-${i}-negative`} role="alert" className={UNDER_NUMBERS} data-testid={`text-item-negative-${i}`}>
                  {NEGATIVE_PRICE}
                </p>
              )}
            </div>
            <div className="mt-1 flex items-center justify-between xl:contents">
              <p className="text-sm font-bold tabular-nums xl:py-2 xl:text-right">
                <span className="font-normal text-muted-foreground xl:hidden">Total : </span>{formatPrice(lineTotal(l))}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-destructive"
                onClick={() => onChange(lines.length > 1 ? lines.filter((_, j) => j !== i) : [newLine()])}
                aria-label={`Supprimer la ligne ${n}`}
                data-testid={`button-remove-item-${i}`}
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="ghost" size="sm" className="-ml-3 text-primary" onClick={() => onChange([...lines, newLine()])} data-testid="button-add-item">
          <Plus /> Ajouter une ligne
        </Button>
        <p className="text-xs text-muted-foreground">Une remise ? Baissez le prix unitaire et notez-la dans la désignation.</p>
      </div>
    </div>
  );
}

/** Lignes d'un document émis : à lire, plus à modifier. */
export function InvoiceLinesView({ lines }: { lines: DraftLine[] }) {
  return (
    <ul className="divide-y">
      {lines.map((l, i) => (
        <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 first:pt-0" data-testid={`row-item-${i}`}>
          <div className="min-w-0 flex-1 basis-48">
            <p className="font-semibold [overflow-wrap:anywhere]">{l.description}</p>
            <p className="text-sm text-muted-foreground tabular-nums">{KIND_LABELS[l.kind]} · {l.quantity} × {formatPrice(l.unitPriceCents ?? 0)}</p>
          </div>
          <p className="font-bold tabular-nums">{formatPrice(lineTotal(l))}</p>
        </li>
      ))}
    </ul>
  );
}
