/** Onglet Informations : coordonnées, facturation et dossier de santé. La barre d'enregistrement est à la page. */
import { AutoTextarea } from "@/components/AutoTextarea";
import { CompanyLookup } from "@/components/CompanyLookup";
import { FeatureGateInline } from "@/components/FeatureGate";
import { Field } from "@/components/Field";
import { MedicationSearch } from "@/components/MedicationSearch";
import { NumberField } from "@/components/NumberField";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ClientEdits, ClientForm } from "@/lib/client-file";
import { formatDateCabinet } from "@/lib/format";
import { ageFromDateOfBirth, computeImc, imcLabel, poidsIdealCreff } from "@/lib/imc";
import { CLIENT_KINDS } from "@/lib/invoicing";

interface ClientInfoFormProps {
  form: ClientForm;
  /** Date de désinscription des messages groupés, s'il y en a une. */
  optedOutAt: number | null;
  fullAccess: boolean;
  onChange: (edits: ClientEdits) => void;
}

const GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2";

export function ClientInfoForm({ form, optedOutAt, fullAccess, onChange }: ClientInfoFormProps) {
  const text = (key: { [K in keyof ClientForm]: ClientForm[K] extends string ? K : never }[keyof ClientForm]) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => onChange({ [key]: e.target.value }),
  });
  const isPro = form.clientType !== "particulier";
  const imc = computeImc(form.heightCm ?? 0, form.weightKg ?? 0);
  const age = ageFromDateOfBirth(form.dateOfBirth);
  const idealWeight = age != null ? poidsIdealCreff(form.heightCm ?? 0, age) : null;

  return (
    <div className="card-naturo space-y-6">
      <section className="space-y-4">
        <h2 className="text-lg">Coordonnées</h2>
        <div className={GRID}>
          <Field label="Prénom"><Input {...text("firstName")} maxLength={255} data-testid="input-firstName" /></Field>
          <Field label="Nom"><Input {...text("lastName")} maxLength={255} data-testid="input-lastName" /></Field>
          <div>
            <Field label="E-mail"><Input type="email" {...text("email")} maxLength={255} data-testid="input-email" /></Field>
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm text-muted-foreground tactile:min-h-11">
              <Checkbox checked={form.emailOptOut} onCheckedChange={(v) => onChange({ emailOptOut: !!v })} data-testid="checkbox-email-opt-out" />
              {form.emailOptOut && optedOutAt
                ? `Désinscrite des messages groupés depuis le ${formatDateCabinet(optedOutAt)}`
                : "Ne pas inclure dans les messages groupés"}
            </label>
          </div>
          <Field label="Téléphone"><Input type="tel" {...text("phone")} maxLength={50} data-testid="input-phone" /></Field>
          {fullAccess && (
            <>
              <Field label="Date de naissance"><Input type="date" {...text("dateOfBirth")} data-testid="input-dob" /></Field>
              <Field label="Adresse"><Input {...text("address")} data-testid="input-address" /></Field>
              <Field label="Code postal"><Input {...text("postalCode")} maxLength={20} data-testid="input-postal-code" /></Field>
              <Field label="Ville"><Input {...text("city")} maxLength={255} data-testid="input-city" /></Field>
            </>
          )}
        </div>
      </section>

      <section className="space-y-4 border-t pt-6">
        <h2 className="text-lg">Facturation</h2>
        <div className={GRID}>
          <div className="space-y-1.5">
            <Label htmlFor="client-type">Type de client</Label>
            <Select value={form.clientType} onValueChange={(clientType) => onChange({ clientType })}>
              <SelectTrigger id="client-type" data-testid="select-client-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CLIENT_KINDS.map(([kind, label]) => <SelectItem key={kind} value={kind}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {isPro && (
            <>
              <Field label="Raison sociale"><Input {...text("companyName")} maxLength={255} data-testid="input-company-name" /></Field>
              <div className="flex items-end gap-2">
                <Field label="SIREN ou SIRET" className="flex-1"><Input {...text("companySiret")} maxLength={32} inputMode="numeric" data-testid="input-company-siret" /></Field>
                <CompanyLookup
                  initialQuery={form.companySiret || form.companyName}
                  testid="button-client-lookup"
                  onPick={(r) => onChange({
                    companyName: r.name, companySiret: r.siret || r.siren, companyVatNumber: r.vatNumber || form.companyVatNumber,
                    ...(fullAccess ? { address: r.address || form.address, postalCode: r.postalCode || form.postalCode, city: r.city || form.city } : {}),
                  })}
                />
              </div>
              <Field label="N° de TVA intracommunautaire"><Input {...text("companyVatNumber")} maxLength={32} data-testid="input-company-vat" /></Field>
              {form.clientType === "public" && <p className="self-end text-sm text-muted-foreground">Organisme public : ses factures se déposent sur Chorus Pro.</p>}
            </>
          )}
        </div>
      </section>

      {fullAccess ? (
        <section className="space-y-4 border-t pt-6">
          <h2 className="text-lg">Dossier de santé</h2>
          <div className={GRID}>
            <Field label="Taille (cm)"><NumberField value={form.heightCm} onValueChange={(heightCm) => onChange({ heightCm })} data-testid="input-height" /></Field>
            <Field label="Poids (kg)" help="Enregistré au kilo près.">
              <NumberField decimals={1} value={form.weightKg} onValueChange={(weightKg) => onChange({ weightKg })}
                onBlur={() => form.weightKg !== null && onChange({ weightKg: Math.round(form.weightKg) })} data-testid="input-weight" />
            </Field>
          </div>
          {(imc != null || idealWeight != null) && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-md bg-secondary p-3 text-sm" data-testid="text-morphologie">
              {imc != null && <span><strong>IMC :</strong> {imc.toLocaleString("fr-FR")}, {imcLabel(imc)}</span>}
              {idealWeight != null && <span><strong>Poids idéal (Creff) :</strong> environ {idealWeight.toLocaleString("fr-FR")} kg</span>}
              {idealWeight == null && imc != null && !age && <span>Renseignez la date de naissance pour le poids idéal (formule de Creff).</span>}
            </div>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Field label="Allergies"><AutoTextarea rows={3} {...text("allergies")} data-testid="input-allergies" /></Field>
            <Field label="Antécédents"><AutoTextarea rows={3} {...text("antecedents")} data-testid="input-antecedents" /></Field>
            <div className="space-y-2 lg:row-span-2">
              <Field label="Traitements en cours" help="Un médicament par ligne, avec la posologie si besoin.">
                <AutoTextarea rows={3} {...text("currentTreatments")} maxLength={5000} data-testid="input-treatments" />
              </Field>
              <MedicationSearch onPick={(name) => onChange({ currentTreatments: [form.currentTreatments.trim(), name].filter(Boolean).join("\n") })} />
            </div>
            <Field label="Hygiène de vie"><AutoTextarea rows={3} {...text("lifestyleNotes")} data-testid="input-lifestyle" /></Field>
            <Field label="Pense-bête" help="Pour vous seule."><AutoTextarea rows={2} {...text("penseBete")} data-testid="input-pensebete" /></Field>
          </div>
        </section>
      ) : (
        <FeatureGateInline
          title="Dossier de santé : réservé à l'abonnement"
          description="Date de naissance, adresse, allergies, antécédents, hygiène de vie et pense-bête : ce que vous avez déjà noté est conservé. Les coordonnées de vos clientes restent gratuites."
          source="fiche-client-sante"
        />
      )}
    </div>
  );
}
