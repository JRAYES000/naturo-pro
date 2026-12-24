/**
 * Création et modification d'un rendez-vous. Montée à neuf à chaque ouverture (clé côté page) :
 * les valeurs de départ ne reviennent pas écraser la saisie.
 */
import { useId, useRef, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import type { Appointment, AppointmentCategory, Client } from "@shared/schema";
import { noticePossible } from "@shared/booking";
import { samePerson } from "@shared/same-person";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ClientCombobox } from "@/components/ClientCombobox";
import { Field } from "@/components/Field";
import { PriceField } from "@/components/NumberField";
import { refreshAppointments } from "@/components/PendingBookings";
import { useConfirm } from "@/hooks/use-confirm";
import { useDialogGuard } from "@/hooks/use-dialog-guard";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { dateKey, parseSlot, timeKey } from "@/lib/agenda-time";
import { durationLabel, formatTarif } from "@/lib/format";
import { invalidateBilling } from "@/lib/invoicing";
import { NotifyClient, noticeText } from "./NotifyClient";

export type FormTarget =
  | { mode: "create"; date: string; time: string; clientId?: number | null }
  | { mode: "edit"; appt: Appointment };

const STATUSES = [["confirmed", "Confirmé"], ["completed", "Terminé"], ["cancelled", "Annulé"], ["blocked", "Bloqué"]] as const;
const PLACES = [["cabinet", "Au cabinet"], ["visio", "En visio"], ["domicile", "Au domicile de la cliente"], ["autre", "Autre lieu"]] as const;
/** Valeur d'une liste Radix, qui refuse la chaîne vide. */
const SAME = "prestation";

function Choice({ label, value, onChange, testid, placeholder, error, children }: {
  label: string; value: string; onChange: (v: string) => void; testid: string; placeholder?: string; error?: string; children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} data-testid={testid}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function AppointmentForm({ target, cats, clients, onClose }: { target: FormTarget; cats: AppointmentCategory[]; clients: Client[]; onClose: () => void }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const clientFieldId = useId(), fileFieldId = useId();
  const editing = target.mode === "edit" ? target.appt : null;
  const initialPlace = editing?.location?.trim() ?? "";
  const knownPlace = PLACES.some(([v]) => v === initialPlace.toLowerCase());
  const inherited = !initialPlace || initialPlace === cats.find((c) => c.id === editing?.categoryId)?.location;

  const [initial] = useState(() => ({
    categoryId: editing?.categoryId ? String(editing.categoryId) : editing || cats.length !== 1 ? "" : String(cats[0].id),
    clientId: String((target.mode === "edit" ? target.appt.clientId : target.clientId) || ""),
    firstName: editing?.clientFirstName ?? "", lastName: editing?.clientLastName ?? "",
    email: editing?.clientEmail ?? "", phone: editing?.clientPhone ?? "",
    date: target.mode === "edit" ? dateKey(target.appt.startAt) : target.date,
    time: target.mode === "edit" ? timeKey(target.appt.startAt) : target.time,
    status: editing?.status ?? "confirmed",
    place: inherited ? SAME : knownPlace ? initialPlace.toLowerCase() : "autre",
    address: knownPlace || inherited ? "" : initialPlace,
    meetLink: editing?.googleMeetLink ?? "",
    notes: editing?.notesBefore ?? "",
    paymentStatus: editing?.paymentStatus ?? "unpaid",
    paymentCents: (editing?.paymentAmountCents || null) as number | null,
    recurrence: "none", occurrences: "4",
    createFile: true, notify: false,
  }));
  const [form, setForm] = useState(initial);
  const [tried, setTried] = useState(false);
  const [more, setMore] = useState(!!(editing && (initial.place !== SAME || initial.meetLink || initial.notes || initial.paymentStatus !== "unpaid")));
  const set = <K extends keyof typeof initial>(key: K) => (value: (typeof initial)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const text = (key: "firstName" | "lastName" | "email" | "phone" | "date" | "time" | "address" | "meetLink" | "notes") => ({
    value: form[key], onChange: (e: { target: { value: string } }) => set(key)(e.target.value),
  });
  const formRef = useRef<HTMLFormElement>(null);
  const { requestClose, dialogProps } = useDialogGuard(JSON.stringify(form) !== JSON.stringify(initial), "ce rendez-vous", onClose);

  const cat = cats.find((c) => String(c.id) === form.categoryId);
  const chosen = clients.find((c) => String(c.id) === form.clientId);
  const typedEmail = form.email.trim().toLowerCase();
  // Même adresse et même prénom qu'une fiche existante : on s'y rattache au lieu d'en faire une deuxième.
  const unnamed = !form.firstName.trim() && !form.lastName.trim();
  const known = !chosen && !editing && typedEmail
    ? clients.find((c) => c.email?.trim().toLowerCase() === typedEmail && (unnamed || samePerson(c, form))) : undefined;
  const pending = editing?.status === "pending";
  const blocked = form.status === "blocked";
  const startAt = parseSlot(form.date, form.time);
  const effectivePlace = form.place === SAME ? cat?.location : form.place;

  const errors = {
    category: !cat && !editing ? "Choisissez une prestation." : undefined,
    date: startAt === null && !form.date ? "Indiquez la date." : undefined,
    time: startAt === null && !form.time ? "Indiquez l'heure." : undefined,
    name: !chosen && !known && !editing && !form.firstName.trim() && !form.lastName.trim() ? "Indiquez au moins un prénom ou un nom." : undefined,
    email: typedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail) ? "Adresse e-mail incomplète." : undefined,
    address: form.place === "autre" && !form.address.trim() ? "Indiquez l'adresse." : undefined,
    meetLink: form.meetLink.trim() && !/^https:\/\/\S+$/i.test(form.meetLink.trim()) ? "Le lien doit commencer par https://" : undefined,
  };
  const shown = tried ? errors : ({} as typeof errors);

  const moved = !!editing && startAt !== null && startAt !== editing.startAt;
  const cancelled = !!editing && form.status === "cancelled" && editing.status !== "cancelled";
  const notice = !!editing && (cancelled ? noticePossible(editing) : moved && startAt !== null && noticePossible({ ...editing, status: form.status, startAt }));
  const noticeEmail = chosen?.email || form.email.trim() || null;

  const saveMut = useMutation({
    mutationFn: async (force: boolean) => {
      let client = chosen ?? known;
      if (!client && !editing && !blocked && form.createFile) {
        client = await (await apiRequest("POST", "/api/clients", {
          firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: typedEmail || null, phone: form.phone.trim() || null,
        })).json() as Client;
        // La fiche existe : un second essai (créneau déjà pris) s'en sert au lieu d'en créer une autre.
        queryClient.setQueryData<Client[]>(["/api/clients"], (list) => [client!, ...(list ?? [])]);
        set("clientId")(String(client.id));
      }
      const minutes = editing && form.categoryId === initial.categoryId ? (editing.endAt - editing.startAt) / 60000 : cat?.durationMinutes ?? 60;
      const values = {
        categoryId: cat?.id ?? null,
        startAt: startAt!, endAt: startAt! + minutes * 60000,
        location: form.place === SAME ? cat?.location ?? null : form.place === "autre" ? form.address.trim() : form.place,
        googleMeetLink: form.meetLink.trim() || null,
        notesBefore: form.notes.trim() || null,
        paymentStatus: form.paymentStatus,
        // « Non payé » avec un montant reçu faussait la facture créée ensuite.
        paymentAmountCents: form.paymentStatus === "unpaid" ? 0 : form.paymentCents ?? 0,
        status: form.status,
        clientId: client?.id ?? null,
        clientFirstName: client ? client.firstName : form.firstName.trim(),
        clientLastName: client ? client.lastName : form.lastName.trim(),
        clientEmail: client ? client.email : typedEmail || null,
        clientPhone: client ? client.phone : form.phone.trim() || null,
      };
      if (editing) {
        // Seulement ce qui a changé : une demande garde son statut, un lieu hérité n'est pas figé.
        const touched = {
          categoryId: form.categoryId !== initial.categoryId,
          startAt: values.startAt !== editing.startAt, endAt: values.endAt !== editing.endAt,
          location: form.place !== initial.place || form.address !== initial.address || (form.place === SAME && form.categoryId !== initial.categoryId),
          googleMeetLink: form.meetLink !== initial.meetLink,
          notesBefore: form.notes !== initial.notes,
          paymentStatus: form.paymentStatus !== initial.paymentStatus,
          paymentAmountCents: form.paymentStatus !== initial.paymentStatus || form.paymentCents !== initial.paymentCents,
          status: form.status !== initial.status,
        } as Record<string, boolean>;
        const person = form.clientId !== initial.clientId || (["firstName", "lastName", "email", "phone"] as const).some((k) => form[k] !== initial[k]);
        const patch = Object.fromEntries(Object.entries(values).filter(([k]) => touched[k] ?? person));
        return (await apiRequest("PATCH", `/api/appointments/${editing.id}`, { ...patch, force, notifyClient: notice && form.notify && !!noticeEmail })).json();
      }
      return (await apiRequest("POST", "/api/appointments", {
        ...values, source: "manual", force,
        ...(form.recurrence !== "none" ? { recurrence: form.recurrence, occurrences: Number(form.occurrences) } : {}),
      })).json();
    },
    onSuccess: (r: { autoInvoice?: "created" | "failed"; clientNotified?: boolean } | unknown[]) => {
      refreshAppointments();
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      invalidateBilling();
      const result = Array.isArray(r) ? {} : (r as { autoInvoice?: string; clientNotified?: boolean });
      const failed = result.autoInvoice === "failed" || result.clientNotified === false;
      const upcoming = !blocked && startAt !== null && startAt > Date.now();
      toast({
        title: Array.isArray(r) ? `${r.length} rendez-vous créés` : editing ? (cancelled ? "Rendez-vous annulé" : "Rendez-vous modifié") : "Rendez-vous créé",
        description: [
          result.autoInvoice === "created" && "Sa facture est prête en brouillon.",
          result.autoInvoice === "failed" && "Sa facture n'a pas pu être créée : utilisez « Créer une facture ».",
          noticeText(result.clientNotified) ?? (upcoming && (!editing || notice) && "La cliente n'est pas prévenue automatiquement."),
        ].filter(Boolean).join(" ") || undefined,
        variant: failed ? "destructive" : "success",
      });
      onClose();
    },
    onError: async (e: Error & { status?: number }) => {
      // Créneau déjà pris : on prévient, la praticienne reste juge de son agenda.
      if (e.status === 409) {
        if (await confirm({ title: "Ce créneau est déjà pris", description: `${e.message} Voulez-vous garder les deux ?`, confirmLabel: "Garder les deux", cancelLabel: "Revenir au formulaire" })) saveMut.mutate(true);
        return;
      }
      toast({ title: "Rendez-vous non enregistré", description: e.message, variant: "destructive" });
    },
  });

  const submit = () => {
    setTried(true);
    if (Object.values(errors).some(Boolean) || startAt === null) {
      if (errors.address || errors.meetLink) setMore(true);
      // Le bouton est collé en bas : sans cela, une erreur plus haut reste hors de vue. Au rendu suivant, les erreurs sont posées.
      requestAnimationFrame(() => {
        const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        first?.focus({ preventScroll: true });
        first?.scrollIntoView({ block: "center" });
      });
      return;
    }
    saveMut.mutate(false);
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) void requestClose(); }}>
      <DialogContent aria-describedby={undefined} {...dialogProps} data-testid="dialog-appointment-form">
        <DialogHeader><DialogTitle>{editing ? "Modifier le rendez-vous" : "Nouveau rendez-vous"}</DialogTitle></DialogHeader>
        <form ref={formRef} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} className="min-w-0 space-y-4">
          <Choice label="Prestation" value={form.categoryId} onChange={set("categoryId")} testid="select-category" placeholder={editing ? "Sans prestation" : "Choisir une prestation"} error={shown.category}>
            {cats.filter((c) => c.isActive !== false || String(c.id) === initial.categoryId).map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>{c.name} · {durationLabel(c.durationMinutes)} · {formatTarif(c.priceCents)}</SelectItem>
            ))}
          </Choice>
          <div className="grid grid-cols-2 gap-3 max-[359px]:grid-cols-1">
            <Field label="Date" error={shown.date}><Input type="date" className="min-w-0" {...text("date")} data-testid="input-date" /></Field>
            <Field label="Heure" error={shown.time}><Input type="time" className="min-w-0" {...text("time")} data-testid="input-time" /></Field>
          </div>
          {!blocked && (
            <div className="space-y-1.5">
              <Label htmlFor={clientFieldId}>Cliente</Label>
              <ClientCombobox id={clientFieldId} clients={clients} value={form.clientId} onChange={set("clientId")} />
            </div>
          )}
          {!chosen && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={blocked ? "Motif" : "Prénom"} error={shown.name}><Input {...text("firstName")} maxLength={255} autoComplete="off" data-testid="input-firstName" /></Field>
                {!blocked && <Field label="Nom"><Input {...text("lastName")} maxLength={255} autoComplete="off" data-testid="input-lastName" /></Field>}
                {!blocked && <Field label="E-mail" optional error={shown.email}><Input type="email" {...text("email")} maxLength={255} autoComplete="off" data-testid="input-clientEmail" /></Field>}
                {!blocked && <Field label="Téléphone" optional><Input type="tel" {...text("phone")} maxLength={50} autoComplete="off" data-testid="input-clientPhone" /></Field>}
              </div>
              {known ? (
                <p className="text-sm text-muted-foreground">Une fiche existe à cette adresse : le rendez-vous sera rattaché à {known.firstName} {known.lastName}.</p>
              ) : !editing && !blocked && (
                <div className="flex items-center gap-3 tactile:min-h-11">
                  <Checkbox id={fileFieldId} checked={form.createFile} onCheckedChange={(v) => set("createFile")(v === true)} data-testid="checkbox-create-client" />
                  <label htmlFor={fileFieldId} className="cursor-pointer text-sm font-semibold">Créer sa fiche</label>
                </div>
              )}
            </div>
          )}
          {editing && !pending && (
            <Choice label="Statut" value={form.status} onChange={set("status")} testid="select-status">
              {STATUSES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
            </Choice>
          )}

          {notice && <NotifyClient email={noticeEmail} checked={form.notify} onChange={set("notify")} />}

          <Collapsible open={more} onOpenChange={setMore}>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" className="-ml-3 text-primary" data-testid="button-more-options">
                Plus d'options <ChevronDown className={`transition-transform ${more ? "rotate-180" : ""}`} />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 pt-2">
              <Choice label="Lieu" value={form.place} onChange={set("place")} testid="input-location">
                <SelectItem value={SAME}>Celui de la prestation</SelectItem>
                {PLACES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </Choice>
              {form.place === "autre" && <Field label="Adresse" error={shown.address}><Input {...text("address")} maxLength={512} data-testid="input-location-other" /></Field>}
              {(effectivePlace === "visio" || form.meetLink) && (
                <Field label="Lien visio" optional error={shown.meetLink} help="Laissez vide si Google Agenda est connecté : le lien Google Meet se crée tout seul.">
                  <Input type="url" {...text("meetLink")} maxLength={512} placeholder="https://" data-testid="input-meet-link" />
                </Field>
              )}
              <Field label="Notes" optional><Textarea {...text("notes")} rows={3} maxLength={5000} data-testid="input-notes" /></Field>
              {!blocked && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Choice label="Paiement" value={form.paymentStatus} onChange={set("paymentStatus")} testid="select-payment-status">
                    <SelectItem value="unpaid">Non payé</SelectItem>
                    <SelectItem value="partial">Payé en partie</SelectItem>
                    <SelectItem value="paid">Payé</SelectItem>
                  </Choice>
                  {form.paymentStatus !== "unpaid" && (
                    <Field label="Montant reçu (€)"><PriceField cents={form.paymentCents} onCentsChange={set("paymentCents")} data-testid="input-payment-amount" /></Field>
                  )}
                </div>
              )}
              {!editing && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Choice label="Répéter" value={form.recurrence} onChange={set("recurrence")} testid="select-recurrence">
                    <SelectItem value="none">Ne pas répéter</SelectItem>
                    <SelectItem value="weekly">Chaque semaine</SelectItem>
                    <SelectItem value="biweekly">Toutes les 2 semaines</SelectItem>
                    <SelectItem value="monthly">Chaque mois</SelectItem>
                  </Choice>
                  {form.recurrence !== "none" && (
                    <Choice label="Nombre de séances" value={form.occurrences} onChange={set("occurrences")} testid="select-occurrences">
                      {Array.from({ length: 11 }, (_, i) => String(i + 2)).map((n) => <SelectItem key={n} value={n}>{n} séances</SelectItem>)}
                    </Choice>
                  )}
                </div>
              )}
            </CollapsibleContent>
          </Collapsible>

          {/* Collé au bas de la fenêtre : le décalage compense sa marge intérieure. */}
          <DialogFooter className="sticky -bottom-5 -mx-5 !-mb-5 flex-row border-t border-border bg-popover px-5 py-4 sm:-bottom-6 sm:-mx-6 sm:!-mb-6 sm:px-6">
            <Button type="button" variant="outline" onClick={() => void requestClose()}>Annuler</Button>
            <Button type="submit" disabled={saveMut.isPending} className="flex-1 max-[359px]:px-2 sm:flex-none" data-testid="button-create-appointment">
              {saveMut.isPending ? "Enregistrement…" : editing ? "Enregistrer" : form.recurrence !== "none" ? `Créer ${form.occurrences} rendez-vous` : "Créer le rendez-vous"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
