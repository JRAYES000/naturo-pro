/**
 * Envoie à chaque formulaire une valeur juste trop longue pour sa colonne MariaDB, et attend un refus.
 *
 * SQLite accepte tout : un champ sans borne passe les tests en local, puis répond 500 en ligne.
 * Les longueurs viennent de shared/schema-mysql.ts : une colonne ajoutée est contrôlée d'office.
 * Compte jetable, supprimé à la fin. Pour un serveur de test, jamais pour la production.
 *
 *   npm run dev            (dans un autre terminal)
 *   npm run test:bornes
 */
import { getTableColumns } from "drizzle-orm";
import type { MySqlColumn, MySqlTable } from "drizzle-orm/mysql-core";
import * as t from "../shared/schema-mysql";

const B = process.env.BASE || "http://localhost:3000";
if (/ecole-naturo\.fr/.test(B)) throw new Error("Contrôle réservé à un serveur de test.");

let cookie = "";
let appels = 0;
async function api(method: string, path: string, body?: unknown) {
  // Une adresse par requête : ce contrôle ne porte pas sur les limiteurs.
  const adresse = `10.${(++appels >> 16) & 255}.${(appels >> 8) & 255}.${appels & 255}`;
  const r = await fetch(B + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Forwarded-For": adresse, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const texte = await r.text();
  let data: any = null;
  try { data = JSON.parse(texte); } catch { /* page HTML */ }
  return { status: r.status, data, texte, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
/** Prépare une ressource valide ; un refus ici rendrait le contrôle vide. */
async function creer(method: string, path: string, body?: unknown) {
  const r = await api(method, path, body);
  if (r.status >= 300) throw new Error(`préparation : ${method} ${path} → ${r.status} ${r.texte.slice(0, 200)}`);
  return r;
}

/** Valeur que la colonne refuse, dans le format attendu par le champ. */
function tropLong(cle: string, col: MySqlColumn): string | number | undefined {
  const type = col.getSQLType();
  if (type === "int") return 2_147_483_648;
  if (type === "text") return "é".repeat(32_768); // 65 536 octets, un de trop
  const n = Number(/^varchar\((\d+)\)$/.exec(type)?.[1]) + 1;
  if (!n) return undefined;
  const complete = (debut: string, fin = "") => debut + "1".repeat(Math.max(1, n - debut.length - fin.length)) + fin;
  if (/email/i.test(cle)) return complete("a", "@a.test");
  if (/url|website|instagram|facebook/i.test(cle)) return complete("https://a.test/");
  return complete(/color/i.test(cle) ? "#" : "");
}

/** Le champ `cle` porte-t-il cette valeur, où que ce soit dans la réponse ? */
const contient = (o: any, cle: string, valeur: unknown): boolean =>
  !!o && typeof o === "object" && (o[cle] === valeur || Object.values(o).some((v) => contient(v, cle, valeur)));

const defauts: string[] = [];
let champs = 0;
let essais: (() => Promise<void>)[] = [];
/** `corps` place le champ essayé dans un envoi par ailleurs valide ; `seulement` limite aux colonnes citées. */
function controler(nom: string, table: MySqlTable, method: string, path: string, corps: (champ: Record<string, unknown>) => unknown, seulement?: string[]) {
  for (const [cle, col] of Object.entries(getTableColumns(table)) as [string, MySqlColumn][]) {
    const valeur = tropLong(cle, col);
    if (valeur === undefined || (seulement && !seulement.includes(cle))) continue;
    champs++;
    essais.push(async () => {
      const r = await api(method, path, corps({ [cle]: valeur }));
      const garde = r.status < 300 && contient(r.data, cle, valeur);
      if (r.status >= 500 || garde) defauts.push(`${nom}, champ ${cle} (${col.getSQLType()}) : ${garde ? "accepté" : `erreur ${r.status}`}`);
    });
  }
}
async function lancer() {
  const file = essais; essais = [];
  await Promise.all(Array.from({ length: 8 }, async () => { for (let e = file.shift(); e; e = file.shift()) await e(); }));
}

const tag = Date.now();
const MDP = "MotDePasse123";
const compte = await creer("POST", "/api/auth/register", { email: `bornes-${tag}@example.invalid`, password: MDP, name: "Camille Bornes" });
cookie = compte.cookie!;

try {
  await creer("POST", "/api/auth/onboarding", {});
  const slug = compte.data.user.slug;
  const [prestation] = (await creer("GET", "/api/categories")).data;
  await creer("PUT", "/api/availability", [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: "08:00", endTime: "20:00" })));
  const cliente = (await creer("POST", "/api/clients", { firstName: "Sophie", lastName: "Martin", email: `s-${tag}@example.invalid`, phone: "0600000000" })).data;
  const debut = Date.now() + 40 * 86_400_000;
  const rdvValide = { clientId: cliente.id, categoryId: prestation.id, startAt: debut, endAt: debut + 3_600_000, status: "confirmed", location: "cabinet" };
  const rdv = (await creer("POST", "/api/appointments", rdvValide)).data;
  const note = (await creer("POST", `/api/appointments/${rdv.id}/note`, { motif: "Fatigue" })).data;
  const ligne = { description: "Consultation", quantity: 1, unitPriceCents: 6000 };
  const facture = (await creer("POST", "/api/invoices", { clientId: cliente.id, items: [ligne] })).data;
  const modele = { name: "Bilan", questions: [{ id: "q1", label: "Sommeil ?", type: "text" }] };
  const questionnaire = (await creer("POST", "/api/anamnesis-templates", modele)).data;
  const programmeValide = { clientId: cliente.id, title: "Programme", content: [{ section: "Semaine 1", items: ["Tisane"] }] };
  const programme = (await creer("POST", "/api/programmes", programmeValide)).data;
  const forfaitValide = { clientId: cliente.id, name: "Carnet", totalSessions: 5, priceCents: 40000 };
  const forfait = (await creer("POST", "/api/packages", forfaitValide)).data;
  const reponseValide = { title: "Hydratation", content: "Boire de l'eau." };
  const postValide = { channel: "instagram", format: "post", title: "Titre", body: "Texte" };

  // Réservation en ligne, avant le profil : un nom de page accepté à tort changerait l'adresse.
  const { slotsByDay } = (await creer("GET", `/api/public/${slug}/availability?duration=60`)).data;
  const startAt = new Date((Object.values(slotsByDay) as string[][]).flat().at(-1)!).getTime();
  const reservation = { categoryId: prestation.id, startAt, firstName: "Zoé", lastName: "Petit", email: "zoe@example.invalid", phone: "0600000000" };
  controler("réservation en ligne", t.clients, "POST", `/api/public/${slug}/book`, (c) => ({ ...reservation, ...c }), ["firstName", "lastName", "email", "phone"]);
  await lancer();
  const message = await api("POST", `/api/public/${slug}/book`, { ...reservation, notes: "é".repeat(32_768) });
  if (message.status !== 400) defauts.push(`réservation en ligne, message de 32 768 caractères : ${message.status}`);

  controler("inscription", t.users, "POST", "/api/auth/register", (c) => ({ email: `x${Math.random()}@example.invalid`, password: MDP, name: "Test", ...c }), ["email", "name"]);
  controler("mise en route", t.users, "POST", "/api/auth/onboarding", (c) => c);
  controler("profil", t.users, "PATCH", "/api/profile", (c) => c);
  controler("ton du studio", t.users, "PUT", "/api/content/profile", (c) => c);
  controler("prestation, création", t.appointmentCategories, "POST", "/api/categories", (c) => ({ name: "Bilan", durationMinutes: 60, priceCents: 6000, color: "#186749", ...c }));
  controler("prestation", t.appointmentCategories, "PATCH", `/api/categories/${prestation.id}`, (c) => c);
  controler("jours bloqués", t.blockedDates, "POST", "/api/blocked-dates", (c) => ({ startDate: "2031-01-01", endDate: "2031-01-02", ...c }));
  controler("cliente, création", t.clients, "POST", "/api/clients", (c) => ({ firstName: "Nadia", lastName: "Roux", email: `n${Math.random()}@example.invalid`, ...c }));
  controler("cliente", t.clients, "PATCH", `/api/clients/${cliente.id}`, (c) => c);
  controler("journal de suivi", t.clientFollowups, "POST", `/api/clients/${cliente.id}/followups`, (c) => ({ kind: "appel", content: "Appel", ...c }));
  controler("document", t.clientDocuments, "POST", `/api/clients/${cliente.id}/documents`, (c) => ({ filename: "a.pdf", mimeType: "application/pdf", dataBase64: Buffer.from("%PDF-1.4").toString("base64"), ...c }));
  controler("rendez-vous, création", t.appointments, "POST", "/api/appointments", (c) => ({ ...rdvValide, ...c }));
  controler("rendez-vous", t.appointments, "PATCH", `/api/appointments/${rdv.id}`, (c) => c);
  controler("note de consultation", t.consultationNotes, "POST", `/api/appointments/${rdv.id}/note`, (c) => c);
  controler("note de consultation, reprise", t.consultationNotes, "PATCH", `/api/notes/${note.id}`, (c) => c);
  controler("facture, création", t.invoices, "POST", "/api/invoices", (c) => ({ clientId: cliente.id, items: [ligne], ...c }));
  controler("facture", t.invoices, "PATCH", `/api/invoices/${facture.id}`, (c) => c);
  controler("ligne de facture", t.invoiceItems, "POST", "/api/invoices", (c) => ({ clientId: cliente.id, items: [{ ...ligne, ...c }] }));
  controler("questionnaire, création", t.anamnesisTemplates, "POST", "/api/anamnesis-templates", (c) => ({ ...modele, ...c }));
  controler("questionnaire", t.anamnesisTemplates, "PATCH", `/api/anamnesis-templates/${questionnaire.id}`, (c) => c);
  controler("programme, création", t.programs, "POST", "/api/programmes", (c) => ({ ...programmeValide, ...c }));
  controler("programme", t.programs, "PATCH", `/api/programmes/${programme.id}`, (c) => c);
  controler("forfait, création", t.packages, "POST", "/api/packages", (c) => ({ ...forfaitValide, ...c }));
  controler("forfait", t.packages, "PATCH", `/api/packages/${forfait.id}`, (c) => c);
  controler("solution", t.naturalSolutions, "POST", "/api/solutions", (c) => ({ name: "Tisane", category: "plante", description: "Texte", ...c }));
  controler("modèle d'e-mail", t.emailTemplates, "PUT", "/api/email-templates/confirmation", (c) => ({ subject: "Objet", bodyHtml: "<p>Bonjour</p>", ...c }));
  controler("réponse enregistrée", t.aiSavedReplies, "POST", "/api/saved-replies", (c) => ({ ...reponseValide, ...c }));
  controler("discussion", t.aiDiscussions, "POST", "/api/discussions", (c) => c);
  controler("contenu du studio", t.contentPosts, "POST", "/api/content/posts", (c) => ({ ...postValide, ...c }));
  await lancer();
} finally {
  const fin = await api("DELETE", "/api/auth/me", { password: MDP, confirm: true });
  if (fin.status >= 300) defauts.push(`compte jetable non supprimé : ${fin.status}`);
}

console.log(defauts.length ? defauts.sort().map((d) => `  ✗ ${d}`).join("\n") : "  ✓ aucun champ ne dépasse sa colonne");
console.log(`\nRÉSULTAT : ${champs} champs essayés, ${defauts.length} défaut(s)`);
process.exit(defauts.length ? 1 : 0);
