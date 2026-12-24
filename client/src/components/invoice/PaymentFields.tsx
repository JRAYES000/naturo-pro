import { Field } from "@/components/Field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PAYMENT_METHODS } from "@/lib/invoicing";

/** Mode et date d'un règlement, tels qu'ils iront au livre des recettes. */
export function PaymentFields({ method, date, onChange, refund = false, idPrefix = "payment" }: {
  method: string;
  /** AAAA-MM-JJ */
  date: string;
  onChange: (patch: { method?: string; date?: string }) => void;
  refund?: boolean;
  idPrefix?: string;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-method`}>{refund ? "Mode de remboursement" : "Mode de règlement"}</Label>
        <Select value={method || "_none"} onValueChange={(v) => onChange({ method: v === "_none" ? "" : v })}>
          <SelectTrigger id={`${idPrefix}-method`} data-testid="select-payment-method"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="_none">Non précisé</SelectItem>
            {PAYMENT_METHODS.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <Field label={refund ? "Date du remboursement" : "Date du règlement"}>
        <Input id={`${idPrefix}-date`} type="date" value={date} onChange={(e) => onChange({ date: e.target.value })} data-testid="input-paid-at" />
      </Field>
    </div>
  );
}
