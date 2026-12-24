/**
 * Fiche cliente : ce qui change, ce qui se résume, ce qui se range dans le temps. Sans React,
 * testé dans client-file.test.ts.
 */
import { CABINET_TZ } from "@shared/format";
import type { Appointment, Client } from "@shared/schema";

// ── Formulaire ───────────────────────────────────────────────────────────────

const CONTACT_FIELDS = ["firstName", "lastName", "email", "phone", "clientType", "companyName", "companySiret", "companyVatNumber", "emailOptOut"] as const;
/** Réservés à l'abonnement : le serveur les refuse sans accès complet. */
const HEALTH_FIELDS = [
  "dateOfBirth", "address", "postalCode", "city", "allergies", "antecedents", "currentTreatments", "lifestyleNotes", "penseBete", "heightCm", "weightKg",
] as const;
const COMPANY_FIELDS = ["companyName", "companySiret", "companyVatNumber"] as const;

export type ClientForm = {
  [K in (typeof CONTACT_FIELDS)[number] | (typeof HEALTH_FIELDS)[number]]:
    K extends "emailOptOut" ? boolean : K extends "heightCm" | "weightKg" ? number | null : string;
};
/** Champs touchés, et eux seuls : ce que le serveur change ailleurs entre-temps reste visible et intact. */
export type ClientEdits = Partial<ClientForm>;

export function clientForm(client: Client, edits: ClientEdits = {}): ClientForm {
  const c = client as any;
  const text = Object.fromEntries([...CONTACT_FIELDS, ...HEALTH_FIELDS].map((k) => [k, c[k] ?? ""]));
  return {
    ...text, clientType: c.clientType || "particulier", emailOptOut: !!c.emailOptOutAt,
    heightCm: c.heightCm ?? null, weightKg: c.weightKg ?? null, ...edits,
  } as ClientForm;
}

const isPro = (form: ClientForm) => form.clientType !== "particulier";
/** `null`, absent et champ vidé disent la même chose ; un nombre s'enregistre arrondi. */
const normal = (v: unknown) => (typeof v === "string" ? v.trim() || null : typeof v === "number" ? Math.round(v) || null : v ?? null);

/**
 * Corps de l'enregistrement : les seuls champs dont la valeur diffère de la fiche du serveur.
 * Vide = rien à enregistrer. Une cliente redevenue particulière perd ses mentions d'entreprise.
 */
export function clientChanges(client: Client, edits: ClientEdits, fullAccess: boolean): Record<string, unknown> {
  const before = clientForm(client);
  const after = clientForm(client, edits);
  if (!isPro(after) && isPro(before)) for (const k of COMPANY_FIELDS) after[k] = "";
  const out: Record<string, unknown> = {};
  for (const k of fullAccess ? [...CONTACT_FIELDS, ...HEALTH_FIELDS] : CONTACT_FIELDS) {
    const value = normal(after[k]);
    if (value === normal(before[k])) continue;
    out[k] = value ?? (k === "firstName" || k === "lastName" ? "" : null);
  }
  return out;
}

// ── Rendez-vous ──────────────────────────────────────────────────────────────

type Appt = Pick<Appointment, "id" | "startAt" | "status">;
/** Ni annulé, ni bloqué, ni en attente de réponse : le même tri que la liste des clientes (storage.ts). */
const isReal = (a: Appt) => !["cancelled", "blocked", "pending"].includes(a.status ?? "");
const cabinetDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: CABINET_TZ });

export function appointmentSummary<T extends Appt>(appts: T[], now = Date.now()): { last: T | null; next: T | null; pending: T | null; count: number } {
  const real = appts.filter(isReal).sort((a, b) => a.startAt - b.startAt);
  return {
    last: real.filter((a) => a.startAt <= now).at(-1) ?? null,
    next: real.find((a) => a.startAt > now) ?? null,
    // Demandée en ligne et pas encore acceptée : à signaler, jamais à présenter comme acquise.
    pending: appts.filter((a) => a.status === "pending" && a.startAt > now).sort((a, b) => a.startAt - b.startAt)[0] ?? null,
    count: real.length,
  };
}

/** Début du suivi : son premier rendez-vous, sinon la création de sa fiche. « sept. 2026 » */
export function clientSince(client: Pick<Client, "createdAt">, appts: Appt[]): string {
  const first = Math.min(client.createdAt, ...appts.filter(isReal).map((a) => a.startAt));
  return new Date(first).toLocaleDateString("fr-FR", { timeZone: CABINET_TZ, month: "short", year: "numeric" });
}

/** Rendez-vous dont la note s'écrit maintenant : celui du jour le plus proche, sinon le dernier passé. */
export function noteAppointment<T extends Appt>(appts: T[], now = Date.now()): T | null {
  const today = appts.filter((a) => isReal(a) && cabinetDay(a.startAt) === cabinetDay(now))
    .sort((a, b) => Math.abs(a.startAt - now) - Math.abs(b.startAt - now));
  return today[0] ?? appointmentSummary(appts, now).last;
}

/** Une séance annulée ou en attente n'a pas de note à écrire. */
export const canHaveNote = (a: Appt) => isReal(a);

/** Date d'une note : celle de la consultation, pas celle de la saisie. */
export function noteDate(note: { appointmentId: number | null; createdAt: number }, appts: Array<Pick<Appt, "id" | "startAt">>): number {
  return appts.find((a) => a.id === note.appointmentId)?.startAt ?? note.createdAt;
}

/** À venir, du plus proche au plus lointain ; passé, du plus récent au plus ancien. */
export function splitByNow<T extends { at: number }>(items: T[], now = Date.now()): { upcoming: T[]; past: T[] } {
  return {
    upcoming: items.filter((i) => i.at > now).sort((a, b) => a.at - b.at),
    past: items.filter((i) => i.at <= now).sort((a, b) => b.at - a.at),
  };
}
