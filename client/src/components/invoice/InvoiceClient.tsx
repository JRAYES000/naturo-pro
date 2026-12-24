import { CompanyLookup } from "@/components/CompanyLookup";
import { Field } from "@/components/Field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type ClientKind = "particulier" | "entreprise" | "association" | "public";

/** Coordonnées figées dans le document, distinctes de la fiche de la cliente. */
export interface InvoiceClientFields {
  clientType: ClientKind;
  clientCompanyName: string;
  clientCompanyId: string;
  clientVatNumber: string;
  clientFirstName: string;
  clientLastName: string;
  clientEmail: string;
  clientAddress: string;
  clientPostalCode: string;
  clientCity: string;
}

const CLIENT_KINDS: Array<[ClientKind, string]> = [
  ["particulier", "Particulier"],
  ["entreprise", "Entreprise ou professionnel"],
  ["association", "Association"],
  ["public", "Organisme public"],
];
const isPro = (v: InvoiceClientFields) => v.clientType !== "particulier";

export function clientDisplayName(v: InvoiceClientFields): string {
  return (isPro(v) && v.clientCompanyName) || `${v.clientFirstName} ${v.clientLastName}`.trim();
}

export function InvoiceClientForm({ value: v, onChange }: { value: InvoiceClientFields; onChange: (patch: Partial<InvoiceClientFields>) => void }) {
  const pro = isPro(v);
  const input = (name: Exclude<keyof InvoiceClientFields, "clientType">, testid: string, maxLength = 255, extra: React.ComponentProps<typeof Input> = {}) => (
    <Input value={v[name]} onChange={(e) => onChange({ [name]: e.target.value })} maxLength={maxLength} data-testid={testid} {...extra} />
  );
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="invoice-client-type">Type de client</Label>
        <Select value={v.clientType} onValueChange={(t) => onChange({ clientType: t as ClientKind })}>
          <SelectTrigger id="invoice-client-type" data-testid="select-client-type"><SelectValue /></SelectTrigger>
          <SelectContent>{CLIENT_KINDS.map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {pro && (
        <>
          <Field label="Raison sociale" className="sm:col-span-2">{input("clientCompanyName", "input-client-company")}</Field>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
            <Field label="SIREN ou SIRET" className="min-w-0 flex-1 basis-40">{input("clientCompanyId", "input-client-siren", 40, { placeholder: "552 032 534" })}</Field>
            <CompanyLookup
              initialQuery={v.clientCompanyId || v.clientCompanyName}
              testid="button-client-lookup"
              onPick={(r) => onChange({
                clientCompanyName: r.name,
                clientCompanyId: r.siret || r.siren,
                ...(r.vatNumber && { clientVatNumber: r.vatNumber }),
                ...(r.address && { clientAddress: r.address }),
                ...(r.postalCode && { clientPostalCode: r.postalCode }),
                ...(r.city && { clientCity: r.city }),
                ...(v.clientType === "entreprise" && { clientType: r.clientKind }),
              })}
            />
          </div>
          <Field label="N° de TVA intracommunautaire" className="sm:col-span-2">{input("clientVatNumber", "input-client-vat", 32, { placeholder: "FR…" })}</Field>
          {v.clientType === "public" && (
            <p className="text-sm text-muted-foreground sm:col-span-2">Facture à un organisme public : elle doit être déposée sur Chorus Pro.</p>
          )}
        </>
      )}
      <Field label={pro ? "Prénom du contact" : "Prénom"}>{input("clientFirstName", "input-client-firstname")}</Field>
      <Field label={pro ? "Nom du contact" : "Nom"}>{input("clientLastName", "input-client-lastname")}</Field>
      <Field label="E-mail" className="sm:col-span-2">{input("clientEmail", "input-client-email", 255, { type: "email" })}</Field>
      <Field label="Adresse" className="sm:col-span-2">{input("clientAddress", "input-client-address", 2000)}</Field>
      <Field label="Code postal">{input("clientPostalCode", "input-client-postal", 20)}</Field>
      <Field label="Ville">{input("clientCity", "input-client-city")}</Field>
    </div>
  );
}

/** Document émis : les coordonnées telles qu'elles y sont imprimées. */
export function InvoiceClientView({ value: v }: { value: InvoiceClientFields }) {
  const rows: Array<[string, string]> = [
    ["Nom", clientDisplayName(v)],
    ["Contact", isPro(v) && v.clientCompanyName ? `${v.clientFirstName} ${v.clientLastName}`.trim() : ""],
    ["SIREN ou SIRET", isPro(v) ? v.clientCompanyId : ""],
    ["N° de TVA", isPro(v) ? v.clientVatNumber : ""],
    ["E-mail", v.clientEmail],
    ["Adresse", [v.clientAddress, `${v.clientPostalCode} ${v.clientCity}`.trim()].filter(Boolean).join(", ")],
  ];
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-semibold [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
