/** Coordonnées, TVA et mentions reprises sur les factures. */
import { useRef } from "react";
import { ImagePlus, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CompanyLookup } from "@/components/CompanyLookup";
import { Field } from "@/components/Field";
import { useToast } from "@/hooks/use-toast";
import { DraftInput } from "./DraftInput";
import { SettingsCard, SettingSwitch } from "./SettingsCard";
import { fieldId, type DraftProps } from "./settings-draft";

const LEGAL_FORMS: Array<[string, string]> = [
  ["EI", "Entreprise individuelle (EI, micro-entreprise)"],
  ["EURL", "EURL"], ["SASU", "SASU"], ["SARL", "SARL"], ["SAS", "SAS"], ["SELARL", "SELARL"],
  ["ASSOCIATION", "Association"], ["AUTRE", "Autre"],
];
const VAT_REGIMES: Array<[string, string]> = [
  ["franchise", "Franchise en base (pas de TVA, art. 293 B)"],
  ["simplifie", "Assujettie, régime réel simplifié"],
  ["normal_trimestriel", "Assujettie, réel normal, déclaration trimestrielle"],
  ["normal_mensuel", "Assujettie, réel normal, déclaration mensuelle"],
];
const VAT_RATES = [20, 10, 5.5, 2.1, 8.5];
const SOCIETES = ["EURL", "SASU", "SARL", "SAS", "SELARL"];
const LOGO_MAX = 200 * 1024;

type Toggle = { value: (field: string) => boolean; set: (field: string, v: boolean) => void; pending: boolean };

export function BillingCard({ form, toggle, fullAccess }: { form: DraftProps; toggle: Toggle; fullAccess: boolean }) {
  const { draft, edit } = form;
  const vat = draft.billingVatRegime !== "franchise";
  return (
    <SettingsCard icon={Receipt} title="Vos factures" description="Vos coordonnées professionnelles apparaîtront sur les factures émises.">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <h4 className="sm:col-span-2">Votre entreprise</h4>
        <Field
          label="Forme juridique"
          className="sm:col-span-2"
          error={form.errorOf("billingLegalForm")}
          help={draft.billingLegalForm === "EI" ? "Vos factures porteront votre nom suivi de la mention « EI », obligatoire pour une entreprise individuelle." : undefined}
        >
          <LegalFormSelect id={fieldId("billingLegalForm")} value={draft.billingLegalForm} onChange={(v) => edit({ billingLegalForm: v })} />
        </Field>
        <DraftInput form={form} name="billingCompanyName" label={draft.billingLegalForm === "EI" ? "Nom commercial" : "Raison sociale"} optional={draft.billingLegalForm === "EI"} placeholder="Cabinet Marie Dupont" className="sm:col-span-2" testid="input-billing-company" />
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
          <DraftInput form={form} name="billingSiret" label="SIRET" placeholder="123 456 789 00012" className="min-w-0 flex-[1_1_12rem]" testid="input-billing-siret" />
          <CompanyLookup
            initialQuery={draft.billingSiret}
            label="Remplir depuis l'annuaire"
            testid="button-billing-lookup"
            onPick={(r) => edit({
              billingSiret: r.siret || r.siren,
              billingAddress: r.address || draft.billingAddress,
              billingPostalCode: r.postalCode || draft.billingPostalCode,
              billingCity: r.city || draft.billingCity,
              billingLegalForm: r.legalForm || draft.billingLegalForm,
              billingVatNumber: r.vatNumber || draft.billingVatNumber,
              billingCompanyName: r.isEI ? draft.billingCompanyName : r.name,
            })}
          />
        </div>
        <DraftInput form={form} name="billingAddress" label="Adresse" autoComplete="street-address" className="sm:col-span-2" testid="input-billing-address" />
        <DraftInput form={form} name="billingPostalCode" label="Code postal" autoComplete="postal-code" testid="input-billing-postal" />
        <DraftInput form={form} name="billingCity" label="Ville" autoComplete="address-level2" testid="input-billing-city" />
        <DraftInput form={form} name="billingCountry" label="Pays" autoComplete="country-name" className="sm:col-span-2" testid="input-billing-country" />
      </div>

      <div className="grid grid-cols-1 gap-4 border-t pt-5 sm:grid-cols-2">
        <h4 className="sm:col-span-2">Coordonnées bancaires</h4>
        <DraftInput form={form} name="billingIban" label="IBAN" placeholder="FR76 …" testid="input-billing-iban" />
        <DraftInput form={form} name="billingBic" label="BIC" testid="input-billing-bic" />
      </div>

      <LogoField value={draft.billingLogoBase64} onChange={(v) => edit({ billingLogoBase64: v })} />

      <div className="space-y-4 border-t pt-5">
        <h4>TVA</h4>
        <Field
          label="Régime de TVA"
          error={form.errorOf("billingVatRegime")}
          help="La naturopathie n'est pas exonérée de TVA : sans franchise en base, la TVA s'applique. Le régime fixe aussi le rythme de l'e-reporting (2027)."
        >
          <OptionSelect id={fieldId("billingVatRegime")} value={draft.billingVatRegime} options={VAT_REGIMES} onChange={(v) => edit({ billingVatRegime: v })} testid="select-vat-regime" />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {vat && (
            <Field label="Taux de TVA">
              <OptionSelect
                id={fieldId("billingVatRate")}
                value={String(draft.billingVatRate / 100)}
                options={VAT_RATES.map((r) => [String(r), `${String(r).replace(".", ",")} %`])}
                onChange={(v) => edit({ billingVatRate: Math.round(Number(v) * 100) })}
                testid="select-vat-rate"
              />
            </Field>
          )}
          <DraftInput
            form={form} name="billingVatNumber" testid="input-billing-vat-number" placeholder={vat ? "FR12 345678901" : undefined}
            label="N° de TVA intracommunautaire" optional={!vat}
            className={vat ? "" : "sm:col-span-2"}
          />
        </div>
        {vat && (
          <SettingSwitch
            id="switch-vat-on-debits"
            title="Option pour le paiement de la TVA d'après les débits"
            description="À cocher seulement si vous avez opté auprès de l'administration."
            checked={toggle.value("billingVatOnDebits")}
            disabled={toggle.pending}
            onChange={(v) => toggle.set("billingVatOnDebits", v)}
            testid="switch-vat-on-debits"
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 border-t pt-5 sm:grid-cols-2">
        <h4 className="sm:col-span-2">Mentions sur la facture</h4>
        {SOCIETES.includes(draft.billingLegalForm) && (
          <>
            <DraftInput form={form} name="billingRcs" label="Immatriculation (RCS ou RM)" placeholder="RCS Lyon 123 456 789" testid="input-billing-rcs" />
            <DraftInput form={form} name="billingShareCapital" label="Capital social" placeholder="1 000 €" testid="input-billing-capital" />
          </>
        )}
        <DraftInput form={form} name="billingMediatorName" label="Médiateur de la consommation" placeholder="Nom du médiateur" testid="input-billing-mediator" />
        <DraftInput form={form} name="billingMediatorUrl" label="Site du médiateur" inputMode="url" placeholder="https://…" testid="input-billing-mediator-url" />
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Obligatoire dès que vous accompagnez des particuliers (art. L612-1 du Code de la consommation) :
          il apparaît sur vos factures aux particuliers.
        </p>
        <DraftInput form={form} name="billingLegalMention" label="Mention complémentaire" optional className="sm:col-span-2" help={vat ? undefined : "La mention « TVA non applicable, art. 293 B du CGI » figure déjà sur vos factures."} testid="input-legal-mention" />
        <DraftInput form={form} name="billingPaymentTerms" label="Conditions de paiement" placeholder="Ex : Paiement à réception" className="sm:col-span-2" testid="input-payment-terms" />
      </div>

      <div className="border-t pt-5">
        <SettingSwitch
          id="switch-auto-invoice"
          title="Facturation automatique"
          description={fullAccess ? "Crée une facture en brouillon dès qu'un rendez-vous passe en « terminé »." : "Inclus dans l'abonnement."}
          checked={fullAccess && toggle.value("autoInvoiceOnCompleted")}
          disabled={!fullAccess || toggle.pending}
          onChange={(v) => toggle.set("autoInvoiceOnCompleted", v)}
          testid="switch-auto-invoice"
        />
      </div>
    </SettingsCard>
  );
}

type SelectProps = { id?: string; value: string; onChange: (v: string) => void; "aria-describedby"?: string; "aria-invalid"?: boolean };

/** Liste dont l'aide et l'erreur de `Field` arrivent bien sur le bouton. */
function OptionSelect({ value, options, onChange, testid, ...trigger }: SelectProps & { options: Array<[string, string]>; testid: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger {...trigger} data-testid={testid}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function LegalFormSelect({ value, onChange, ...rest }: SelectProps) {
  return (
    <OptionSelect
      {...rest}
      value={value || "_none"}
      options={[["_none", "Choisir…"], ...LEGAL_FORMS]}
      onChange={(v) => onChange(v === "_none" ? "" : v)}
      testid="select-billing-legal-form"
    />
  );
}

function LogoField({ value, onChange }: { value: string; onChange: (dataUrl: string) => void }) {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const load = (file: File | undefined) => {
    if (!file) return;
    if (file.size > LOGO_MAX) {
      toast({ title: "Image trop lourde", description: "200 Ko au maximum. Réduisez-la, puis réessayez.", variant: "destructive" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => onChange(reader.result as string);
    reader.readAsDataURL(file);
  };
  return (
    <div className="space-y-3 border-t pt-5">
      <h4>Logo</h4>
      {value && <img src={value} alt="Votre logo" className="h-16 w-auto max-w-full rounded-sm border bg-white object-contain" />}
      <input
        ref={input} type="file" accept="image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-label="Logo"
        onChange={(e) => { load(e.target.files?.[0]); e.target.value = ""; }}
        data-testid="input-billing-logo"
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => input.current?.click()} data-testid="button-import-logo">
          <ImagePlus /> {value ? "Changer de logo" : "Importer un logo"}
        </Button>
        {value && <Button type="button" variant="ghost" className="text-destructive" onClick={() => onChange("")} data-testid="button-remove-logo">Retirer</Button>}
      </div>
      <p className="text-xs text-muted-foreground">PNG ou JPG, 200 Ko au maximum.</p>
    </div>
  );
}
