/**
 * Campagne de tests fonctionnels Naturo Pro.
 * Crée une praticienne neuve et exerce le produit comme un vrai utilisateur.
 * Aucune donnée existante n'est touchée ; le compte de test est supprimé à la fin.
 */
import { createHmac } from "node:crypto";

const B = process.env.BASE || "http://localhost:3000";

let cookie = "";
const resultats = [];
let sectionCourante = "";

const section = (t) => { sectionCourante = t; console.log(`\n\x1b[1m── ${t}\x1b[0m`); };
function note(ok, label, detail = "") {
  resultats.push({ section: sectionCourante, ok, label, detail });
  console.log(`  ${ok ? "\x1b[32m✓\x1b[0m" : "\x1b[31m✗\x1b[0m"} ${label}${detail ? "  \x1b[2m" + detail + "\x1b[0m" : ""}`);
}

async function api(method, path, body, opts = {}) {
  const h = { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) };
  const r = await fetch(B + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
  const sc = r.headers.get("set-cookie");
  if (sc && !opts.noCookie) cookie = sc.split(";")[0];
  const ct = r.headers.get("content-type") || "";
  let data = null;
  if (ct.includes("json")) data = await r.json().catch(() => null);
  else if (opts.binary) data = Buffer.from(await r.arrayBuffer());
  else data = await r.text().catch(() => null);
  return { status: r.status, data, headers: r.headers };
}

const tag = Date.now();
const EMAIL = `e2e-${tag}@example.invalid`;
const MDP = "MotDePasse123";
let userId, catId, clientId, apptId, invoiceId, tplId, anamneseToken, progId, packId, docId;

// ─────────────────────────────────────────────────────────────────────────────
section("Inscription et authentification");
{
  const r = await api("POST", "/api/auth/register", { email: EMAIL, password: MDP, name: "Camille Durand" });
  note(r.status === 200 && !!r.data?.user, "inscription", `slug=${r.data?.user?.slug}`);
  userId = r.data?.user?.id;
  note(r.data?.user?.plan === "trial" && r.data?.user?.daysUntilTrialEnds === 30, "essai de 30 jours initialisé");
  note(!("passwordHash" in (r.data?.user || {})) && !("resendApiKey" in (r.data?.user || {})), "aucun secret dans la réponse");

  const cats = await api("GET", "/api/categories");
  note(cats.data?.length === 3, "3 prestations pré-remplies", `${cats.data?.length}`);

  const dup = await api("POST", "/api/auth/register", { email: EMAIL, password: MDP, name: "Doublon" }, { noCookie: true });
  note(dup.status === 409, "email déjà pris refusé");

  const faible = await api("POST", "/api/auth/register", { email: `x${tag}@example.invalid`, password: "123", name: "X" }, { noCookie: true });
  note(faible.status === 400, "mot de passe trop court refusé");

  const bad = await api("POST", "/api/auth/login", { email: EMAIL, password: "mauvais" }, { noCookie: true });
  note(bad.status === 401, "mauvais mot de passe refusé");

  const ok = await api("POST", "/api/auth/login", { email: EMAIL, password: MDP });
  note(ok.status === 200, "connexion");

  const me = await api("GET", "/api/auth/me");
  note(me.status === 200 && me.data?.user?.email === EMAIL, "session active");

  const anon = await fetch(B + "/api/clients");
  note(anon.status === 401, "accès sans session refusé");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Assistant de configuration (onboarding)");
{
  // Contrat CLIENT ↔ SERVEUR. onboardingSchema est `.strict()` : le moindre écart de
  // nom de champ fait échouer tout l'assistant en 400, sans rien enregistrer. C'est
  // arrivé en production — `specialties` en chaîne au lieu d'un tableau et une clé
  // `firstService` au lieu de `firstCategory`. Ce test rejoue la charge utile exacte
  // de client/src/pages/Onboarding.tsx.
  const av0 = await api("GET", "/api/availability");
  note(av0.data?.length === 10, "horaires par défaut pré-remplis à l'inscription", `${av0.data?.length} plages`);

  const r = await api("POST", "/api/auth/onboarding", {
    phone: "0612345678", city: "Lyon", address: "12 rue des Plantes",
    bio: "Naturopathe certifiée à Lyon",
    specialties: ["Stress", "Sommeil"],
    firstCategory: { name: "Consultation découverte", durationMinutes: 60, priceCents: 6000, color: "#17EC9B" },
  });
  note(r.status === 200, "assistant rempli accepté", r.status === 200 ? "" : JSON.stringify(r.data).slice(0, 120));

  const me = await api("GET", "/api/auth/me");
  note(me.data?.user?.bio === "Naturopathe certifiée à Lyon", "bio enregistrée");
  note(me.data?.user?.city === "Lyon", "ville enregistrée");
  note(me.data?.user?.onboardingCompleted === true, "assistant marqué terminé");
  const cats = await api("GET", "/api/categories");
  const nouvelle = (cats.data || []).find((c) => c.name === "Consultation découverte");
  note(!!nouvelle && nouvelle.color === "#17EC9B", "prestation créée avec la couleur choisie");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Profil, prestations et disponibilités");
{
  const p = await api("PATCH", "/api/profile", { bio: "Naturopathe à Lyon", city: "Lyon", phone: "0612345678" });
  note(p.status === 200 && p.data?.user?.bio === "Naturopathe à Lyon", "mise à jour du profil");

  const c = await api("POST", "/api/categories", { name: "Bilan complet", durationMinutes: 90, priceCents: 9000, color: "#186749" });
  note(c.status === 200 && c.data?.id, "création d'une prestation");
  catId = c.data?.id;

  const cm = await api("PATCH", `/api/categories/${catId}`, { priceCents: 9500 });
  note(cm.status === 200 && cm.data?.priceCents === 9500, "modification du tarif");

  const av = await api("PUT", "/api/availability", [
    { dayOfWeek: 2, startTime: "09:00", endTime: "12:00" },
    { dayOfWeek: 2, startTime: "14:00", endTime: "18:00" },
    { dayOfWeek: 4, startTime: "09:00", endTime: "17:00" },
  ]);
  note(av.status === 200, "enregistrement des disponibilités", `${av.data?.length ?? "?"} plages`);
  const avl = await api("GET", "/api/availability");
  note(avl.data?.length === 3, "relecture des disponibilités");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Clients");
{
  const c = await api("POST", "/api/clients", {
    firstName: "Sophie", lastName: "Martin", email: `sophie-${tag}@example.invalid`,
    phone: "0698765432", dateOfBirth: "1985-04-12", allergies: "Arachides",
    antecedents: "Migraines chroniques", lifestyleNotes: "Sédentaire",
  });
  note(c.status === 200 && c.data?.id, "création d'une fiche cliente");
  clientId = c.data?.id;

  const g = await api("GET", `/api/clients/${clientId}`);
  note(g.data?.allergies === "Arachides", "données de santé enregistrées");

  const s = await api("GET", "/api/clients?search=sophie");
  note(s.data?.length === 1, "recherche par prénom");
  const s2 = await api("GET", "/api/clients?search=SOPHIE");
  note(s2.data?.length === 1, "recherche insensible à la casse");
  const s3 = await api("GET", "/api/clients?search=zzzintrouvable");
  note(s3.data?.length === 0, "recherche sans résultat");

  const u = await api("PATCH", `/api/clients/${clientId}`, { phone: "0600000001" });
  note(u.status === 200 && u.data?.phone === "0600000001", "modification de la fiche");

  // Traitements en cours, avec la recherche dans la base publique des médicaments.
  const traitement = await api("PATCH", `/api/clients/${clientId}`, { currentTreatments: "DOLIPRANE 1000 mg, comprimé" });
  note(traitement.status === 200 && traitement.data?.currentTreatments === "DOLIPRANE 1000 mg, comprimé", "traitements en cours enregistrés");
  const medic = await api("GET", "/api/medications?q=doliprane");
  note(medic.status === 200 && Array.isArray(medic.data?.results) && medic.data?.source?.label === "BDPM (ANSM)", "recherche dans la base des médicaments",
    `${medic.data?.results?.length ?? 0} résultat(s)`);

  // Lot 2b — journal de suivi et archivage.
  const suivi = await api("POST", `/api/clients/${clientId}/followups`, { kind: "appel", content: "Appel de suivi" });
  note(suivi.status === 201 && suivi.data?.kind === "appel", "journal de suivi : entrée ajoutée");
  const journal = await api("GET", `/api/clients/${clientId}/followups`);
  note(journal.data?.length === 1, "journal de suivi : lecture");
  const arch = await api("POST", `/api/clients/${clientId}/archive`, { archived: true });
  note(arch.status === 200 && !!arch.data?.archivedAt, "archivage d'une fiche");
  const desarch = await api("POST", `/api/clients/${clientId}/archive`, { archived: false });
  note(desarch.status === 200 && desarch.data?.archivedAt === null, "désarchivage d'une fiche");

  const doc = await api("POST", `/api/clients/${clientId}/documents`, {
    filename: "analyse-sanguine.pdf", mimeType: "application/pdf",
    dataBase64: Buffer.from("%PDF-1.4 faux document de test").toString("base64"),
  });
  note(doc.status === 201 && doc.data?.id, "upload d'un document");
  docId = doc.data?.id;
  note(!("dataBase64" in (doc.data || {})), "le contenu du document n'est pas renvoyé dans la liste");

  const dl = await api("GET", `/api/documents/${docId}/download`, null, { binary: true });
  note(dl.status === 200 && dl.data?.toString().includes("%PDF"), "téléchargement du document");

  const trop = await api("POST", `/api/clients/${clientId}/documents`, {
    filename: "gros.pdf", mimeType: "application/pdf", dataBase64: "A".repeat(7_000_001),
  });
  note(trop.status === 413, "fichier trop volumineux refusé");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Agenda");
{
  const mardiProchain = (() => {
    const d = new Date(Date.now() + 7 * 86400000);
    while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
    d.setUTCHours(8, 0, 0, 0); // 10h Paris l'été
    return d.getTime();
  })();

  const a = await api("POST", "/api/appointments", {
    clientId, categoryId: catId, startAt: mardiProchain, endAt: mardiProchain + 90 * 60000,
    status: "confirmed", location: "cabinet",
  });
  note(a.status === 200 && a.data?.id, "création d'un rendez-vous");
  apptId = a.data?.id;

  const l = await api("GET", "/api/appointments");
  note(Array.isArray(l.data) && l.data.some((x) => x.id === apptId), "le RDV apparaît dans l'agenda");

  const m = await api("PATCH", `/api/appointments/${apptId}`, { notesBefore: "Apporter le bilan" });
  note(m.status === 200 && m.data?.notesBefore === "Apporter le bilan", "modification du RDV");

  const n = await api("POST", `/api/appointments/${apptId}/note`, {
    motif: "Fatigue chronique", anamnese: "Sommeil perturbé", bilan: "Terrain déminéralisé",
    conseilsAlimentaires: "Réduire les sucres", hygieneDeVie: "Marche 30 min/j", suivi: "Revoir dans 3 semaines",
  });
  note(n.status === 200 && n.data?.id, "compte-rendu de consultation");
  const nl = await api("GET", `/api/appointments/${apptId}/note`);
  note(nl.data?.motif === "Fatigue chronique", "relecture du compte-rendu");

  const ics = await api("GET", `/api/appointments/${apptId}/ics`);
  note(ics.status === 200 && String(ics.data).includes("BEGIN:VCALENDAR"), "export .ics");

  const rec = await api("POST", "/api/appointments", {
    clientId, categoryId: catId, startAt: mardiProchain + 86400000, endAt: mardiProchain + 86400000 + 3600000,
    status: "confirmed", recurrence: "weekly", occurrences: 3,
  });
  note(rec.status === 200 && Array.isArray(rec.data) && rec.data.length === 3, "récurrence hebdomadaire ×3", `${rec.data?.length} créés`);
  for (const r of rec.data || []) await api("DELETE", `/api/appointments/${r.id}`);

  const autre = await api("GET", "/api/appointments/999999");
  note(autre.status === 404, "RDV d'un autre praticien inaccessible");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Page publique et réservation (parcours cliente)");
let slug, tokenGestion;
{
  const me = await api("GET", "/api/auth/me");
  slug = me.data.user.slug;

  const pub = await fetch(`${B}/api/public/${slug}`).then((r) => r.json());
  note(pub.naturo?.name === "Camille Durand", "page publique accessible sans compte");
  note(Array.isArray(pub.categories) && pub.categories.length >= 4, "prestations visibles", `${pub.categories?.length}`);
  note(!("email" in pub.naturo) && !("phone" in pub.naturo), "pas de données privées sur la page publique");

  const cat = pub.categories.find((c) => c.id === catId);
  const av = await fetch(`${B}/api/public/${slug}/availability?duration=${cat.durationMinutes}`).then((r) => r.json());
  const jours = Object.keys(av.slotsByDay || {}).sort();
  note(jours.length > 0, "créneaux proposés", `${jours.length} jours`);
  if (!jours.length) { console.log("  Arret : aucun creneau, la suite du parcours en depend."); process.exit(1); }

  // jours[0] peut être aujourd'hui, déjà entamé : les créneaux du matin sont filtrés
  // et « premier créneau à 09:00 » échoue selon l'heure à laquelle la CI tourne (vu
  // le 04/08, un mardi, à 13h24 Paris → 15:30). On teste sur le premier jour entier.
  const aujourdhui = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const jour = jours.find((j) => j > aujourdhui) ?? jours[0];

  const heures = av.slotsByDay[jour].map((i) =>
    new Date(i).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  note(heures[0] === "09:00", "premier créneau à l'heure saisie (09:00 Paris)", `${jour} ${heures[0]}`);
  note(jours.every((j) => [2, 4].includes(new Date(j + "T12:00:00Z").getUTCDay())), "uniquement les jours d'ouverture");

  const creneau = new Date(av.slotsByDay[jour][0]).getTime();
  const resa = await fetch(`${B}/api/public/${slug}/book`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ categoryId: cat.id, startAt: creneau, firstName: "Léa", lastName: "Bernard",
      email: `lea-${tag}@example.invalid`, phone: "0611223344", notes: "Première consultation" }),
  });
  const rj = await resa.json();
  note(resa.status === 200 && rj.appointment?.id, "réservation par une cliente");

  const conflit = await fetch(`${B}/api/public/${slug}/book`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ categoryId: cat.id, startAt: creneau, firstName: "Autre", lastName: "Cliente",
      email: `autre-${tag}@example.invalid`, phone: "0611223355" }),
  });
  note(conflit.status === 409, "créneau déjà pris refusé");

  const proche = await fetch(`${B}/api/public/${slug}/book`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ categoryId: cat.id, startAt: Date.now() + 3600000, firstName: "Trop", lastName: "Tot",
      email: `t-${tag}@example.invalid`, phone: "0611223366" }),
  });
  note(proche.status === 400 || proche.status === 409, "réservation à moins de 2 h refusée");

  const mail = await fetch(`${B}/api/public/${slug}/book`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ categoryId: cat.id, startAt: creneau + 86400000 * 2, firstName: "Sans", lastName: "Mail",
      email: "pas-un-email", phone: "0611223377" }),
  });
  note(mail.status === 400, "email invalide refusé");

  const inconnu = await fetch(`${B}/api/public/slug-qui-nexiste-pas`);
  note(inconnu.status === 404, "praticien inexistant → 404");

  // Lien de gestion (annulation / report) — le token est généré par le rappel J-1
  await new Promise((r) => setTimeout(r, 1500)); // le token de gestion est posé en tache de fond par l email de confirmation
  const ap = await api("GET", "/api/appointments");
  const resaId = rj.appointment.id;
  const cancelTok = ap.data.find((x) => x.id === resaId)?.cancelToken;
  tokenGestion = cancelTok;
  if (tokenGestion) {
    const g = await fetch(`${B}/api/public/manage/${tokenGestion}`).then((r) => r.json());
    note(!!g.appointment, "consultation du RDV par lien public");
    note(g.canCancel === true && g.canReschedule === true, "annulation et report proposés");
  } else {
    note(false, "token de gestion présent sur le RDV", "absent — le lien n'est créé qu'au rappel J-1");
  }
  const faux = await fetch(`${B}/api/public/manage/token-bidon`);
  note(faux.status === 404, "lien de gestion invalide → 404");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Facturation");
{
  const f = await api("POST", "/api/invoices", {
    clientId, items: [
      { description: "Consultation de naturopathie", quantity: 1, unitPriceCents: 9500 },
      { description: "Complément alimentaire", quantity: 2, unitPriceCents: 1250 },
    ],
  });
  note(f.status === 201 && f.data?.number, "création d'un brouillon de facture", f.data?.number);
  invoiceId = f.data?.id;
  note(f.data?.subtotalCents === 12000, "sous-total correct", `${f.data?.subtotalCents} c`);
  note(f.data?.totalCents === 12000, "total sans TVA (défaut)", `${f.data?.totalCents} c`);
  // Réforme 2026 : le numéro légal n'est attribué qu'à l'émission.
  note(/^BROUILLON-/.test(f.data?.number || ""), "brouillon sans numéro légal", f.data?.number);

  const f2 = await api("POST", "/api/invoices", { clientId, items: [{ description: "Suivi", quantity: 1, unitPriceCents: 5000 }] });
  const e1 = await api("POST", `/api/invoices/${invoiceId}/issue`);
  note(e1.status === 200 && /^FACT-\d{4}-\d{4}$/.test(e1.data?.number || ""), "émission : numéro légal attribué", e1.data?.number);
  const e2 = await api("POST", `/api/invoices/${f2.data?.id}/issue`);
  const n1 = parseInt((e1.data?.number || "").split("-")[2], 10);
  const n2 = parseInt((e2.data?.number || "").split("-")[2], 10);
  note(n2 === n1 + 1, "numérotation séquentielle à l'émission", `${e1.data?.number} → ${e2.data?.number}`);
  const reemis = await api("PATCH", `/api/invoices/${invoiceId}`, { status: "draft" });
  note(reemis.status === 409, "une facture émise ne repasse pas en brouillon");

  const pdf = await api("GET", `/api/invoices/${invoiceId}/pdf`, null, { binary: true });
  note(pdf.status === 200 && pdf.data?.slice(0, 4).toString() === "%PDF", "génération du PDF", `${pdf.data?.length} o`);
  note(pdf.data?.includes("factur-x.xml"), "PDF Factur-X (XML embarqué)");
  const xml = await api("GET", `/api/invoices/${invoiceId}/facturx.xml`, null, { binary: true });
  note(xml.status === 200 && xml.data?.toString().includes("urn:cen.eu:en16931:2017"), "XML Factur-X EN 16931");

  const avoir = await api("POST", `/api/invoices/${f2.data?.id}/avoir`);
  note(avoir.status === 201 && avoir.data?.docType === "avoir" && avoir.data?.creditedInvoiceId === f2.data?.id, "avoir lié à sa facture");

  // Lot 2b — devis accepté en ligne puis converti ; lien public d'une facture émise.
  const devis = await api("POST", "/api/invoices", {
    docType: "devis", clientId, dueDate: Date.now() + 30 * 86400000,
    items: [{ description: "Programme 3 mois", quantity: 1, unitPriceCents: 24000 }],
  });
  const lien = await api("POST", `/api/invoices/${devis.data?.id}/share-link`);
  const jeton = (lien.data?.url || "").split("/").pop();
  note(lien.status === 200 && /^[a-f0-9]{32}$/.test(jeton), "lien public d'un devis");
  const pageDevis = await api("GET", `/api/public/doc/${jeton}`);
  note(pageDevis.status === 200 && String(pageDevis.data).includes("Accepter le devis"), "page publique du devis");
  const accord = await fetch(`${B}/api/public/doc/${jeton}/accept`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "signerName=Sophie+Martin&consent=1", redirect: "manual",
  });
  const devisApres = await api("GET", `/api/invoices/${devis.data?.id}`);
  note(accord.status === 303 && devisApres.data?.status === "accepted" && devisApres.data?.quoteSignerName === "Sophie Martin",
    "devis accepté en ligne (bon pour accord)");
  const conv = await api("POST", `/api/invoices/${devis.data?.id}/convert`);
  note(conv.status === 201 && conv.data?.docType === "invoice" && conv.data?.status === "draft" && conv.data?.id !== devis.data?.id,
    "devis converti en nouveau brouillon de facture");
  const lienFacture = await api("POST", `/api/invoices/${invoiceId}/share-link`);
  const pageFacture = await api("GET", `/api/public/doc/${(lienFacture.data?.url || "").split("/").pop()}`);
  note(pageFacture.status === 200 && String(pageFacture.data).includes(e1.data?.number), "page publique d'une facture émise");

  const paye = await api("PATCH", `/api/invoices/${invoiceId}`, { status: "paid", paymentMethod: "transfer", paidAt: Date.now() });
  note(paye.status === 200 && paye.data?.status === "paid", "passage en payée");

  const list = await api("GET", "/api/invoices?status=paid");
  note(list.data?.some((i) => i.id === invoiceId), "filtre par statut");

  const auto = await api("PATCH", `/api/appointments/${apptId}`, { status: "completed" });
  note(auto.status === 200, "RDV marqué terminé");
  const depuisRdv = await api("POST", `/api/invoices/from-appointment/${apptId}`);
  note(depuisRdv.status === 201 || depuisRdv.status === 200, "facture depuis un RDV");

  const inexistante = await api("GET", "/api/invoices/999999");
  note(inexistante.status === 404, "facture d'un autre praticien inaccessible");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Anamnèse, programmes, forfaits");
{
  const t = await api("POST", "/api/anamnesis-templates", {
    name: "Bilan de vitalité", description: "Questionnaire initial",
    questions: [{ id: "q1", label: "Comment dormez-vous ?", type: "text" }],
  });
  note(t.status === 200 || t.status === 201, "création d'un questionnaire d'anamnèse");
  tplId = t.data?.id;

  if (tplId) {
    const env = await api("POST", "/api/anamnesis-responses", { templateId: tplId, clientId });
    note(env.status === 200 || env.status === 201, "envoi du questionnaire à une cliente");
    anamneseToken = env.data?.token;
    if (anamneseToken) {
      const pub = await fetch(`${B}/api/public/anamnese/${anamneseToken}`);
      note(pub.status === 200, "questionnaire accessible par la cliente sans compte");
      const rep = await fetch(`${B}/api/public/anamnese/${anamneseToken}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: { q1: "Mal, je me réveille la nuit" } }),
      });
      note(rep.status === 200, "soumission des réponses");
    } else note(false, "token d'anamnèse récupéré");
    const faux = await fetch(`${B}/api/public/anamnese/token-bidon`);
    note(faux.status === 404, "questionnaire avec token invalide → 404");
  }

  const p = await api("POST", "/api/programmes", { clientId, title: "Programme detox 21 jours", content: [{ section: "Semaine 1", items: ["Tisane de romarin le matin"] }] });
  note(p.status === 200 || p.status === 201, "création d'un programme");
  progId = p.data?.id;

  const k = await api("POST", "/api/packages", { clientId, name: "Carnet 5 séances", totalSessions: 5, priceCents: 40000 });
  note(k.status === 200 || k.status === 201, "création d'un forfait");
  packId = k.data?.id;
  if (packId) {
    const use = await api("PATCH", `/api/packages/${packId}`, { usedSessions: 1 });
    note(use.status === 200 && use.data?.usedSessions === 1, "décompte d'une séance");
  }

  const sol = await api("GET", "/api/solutions");
  note(Array.isArray(sol.data) && sol.data.length > 50, "base de solutions naturelles", `${sol.data?.length} entrées`);

  // Lot 3a — bilan noté : score calculé à la soumission.
  const bilan = await api("POST", "/api/anamnesis-templates", {
    name: "Bilan noté — vitalité", questions: [
      { id: "e1", label: "Énergie au réveil", type: "scale", required: true },
      { id: "e2", label: "Coups de fatigue", type: "scale", required: true, reverse: true },
    ],
    scoring: { higherIsBetter: true, bands: [{ upTo: 39, label: "Vitalité basse" }, { upTo: 100, label: "Bonne vitalité" }] },
  });
  const lienBilan = await api("POST", "/api/anamnesis-responses", { templateId: bilan.data?.id, clientId });
  await fetch(`${B}/api/public/anamnese/${lienBilan.data?.token}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers: { e1: 10, e2: 1 } }),
  });
  const reponses = await api("GET", `/api/anamnesis-responses?clientId=${clientId}`);
  const noté = (reponses.data || []).find((r) => r.id === lienBilan.data?.id);
  note(noté?.score === 100 && noté?.scoreLabel === "Bonne vitalité", "bilan noté : score et interprétation", `${noté?.score}/100`);
}

// ─────────────────────────────────────────────────────────────────────────────
section("Espace cliente");
{
  // Programme par étapes partagé avec la cliente.
  const aujourdhui = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const prog = await api("POST", "/api/programmes", {
    clientId, title: "Programme par étapes", status: "sent", startDate: aujourdhui,
    content: [{ section: "Étape 1", items: ["Eau chaude citronnée"], durationDays: 7 }, { section: "Étape 2", items: ["Légumes verts"], durationDays: 14 }],
  });
  const invit = await api("POST", `/api/clients/${clientId}/portal-invite`);
  const jeton = (invit.data?.url || "").split("/").pop();
  note(invit.status === 200 && /^[a-f0-9]{64}$/.test(jeton), "invitation à l'espace cliente");

  const portail = async (method, path, body, c) => {
    const r = await fetch(B + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(c ? { Cookie: c } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => null), setCookie: r.headers.get("set-cookie") };
  };
  const echange = await portail("POST", "/api/public/portal/exchange", { token: jeton });
  const cookiePortail = (echange.setCookie || "").split(";")[0];
  note(echange.status === 200 && cookiePortail.startsWith("naturo_portal="), "lien échangé contre une session");
  const reutilise = await portail("POST", "/api/public/portal/exchange", { token: jeton });
  note(reutilise.status === 410, "lien de connexion à usage unique");

  const moi = await portail("GET", "/api/portal/me", null, cookiePortail);
  note(moi.status === 200 && moi.data?.client?.firstName === "Sophie" && moi.data?.programmes?.some((p) => p.id === prog.data?.id),
    "espace : programmes partagés");
  note(moi.data?.bilans?.some((b) => b.score === 100), "espace : bilans notés");
  note(!JSON.stringify(moi.data || {}).includes("antecedents"), "espace : aucune donnée de santé de la fiche exposée");

  const detail = await portail("GET", `/api/portal/programmes/${prog.data?.id}`, null, cookiePortail);
  note(detail.status === 200 && detail.data?.current === 0 && detail.data?.stages?.[1]?.start, "programme : étape du jour et calendrier");
  const releve = await portail("POST", `/api/portal/programmes/${prog.data?.id}/checkins`, { adherence: 2, energy: 4, note: "Bonne journée" }, cookiePortail);
  note(releve.status === 200 && releve.data?.adherence === 2, "relevé d'observance de la cliente");
  const futur = await portail("POST", `/api/portal/programmes/${prog.data?.id}/checkins`, { day: "2099-01-01", adherence: 2 }, cookiePortail);
  note(futur.status === 400, "relevé dans le futur refusé");
  const vuPraticienne = await api("GET", `/api/programmes/${prog.data?.id}/checkins`);
  note(vuPraticienne.data?.stats?.rate === 100, "observance visible par la praticienne", `${vuPraticienne.data?.stats?.rate} %`);

  const sansSession = await portail("GET", "/api/portal/me");
  note(sansSession.status === 401, "espace inaccessible sans session");
  const deco = await portail("POST", "/api/portal/logout", {}, cookiePortail);
  const apresDeco = await portail("GET", "/api/portal/me", null, cookiePortail);
  note(deco.status === 200 && apresDeco.status === 401, "déconnexion de l'espace");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Brevo et import d'anciennes notes");
{
  // Sans appel au vrai Brevo ni à l'IA : états, garde-fous et enregistrement relu.
  const etat = await api("GET", "/api/integrations/brevo");
  note(etat.status === 200 && etat.data?.connected === false, "Brevo : non connecté par défaut");
  const sansCompte = await api("PATCH", "/api/integrations/brevo", { smsRemindersEnabled: true });
  note(sansCompte.status === 409, "Brevo : réglages refusés sans compte connecté");

  const tropCourt = await api("POST", `/api/clients/${clientId}/import-notes`, { text: "trop court" });
  note(tropCourt.status === 400, "import : texte trop court refusé");
  const avant = await api("GET", `/api/clients/${clientId}/notes`);
  const enreg = await api("POST", `/api/clients/${clientId}/import-notes/save`, {
    consultations: [{ date: "2024-03-12", motif: "Fatigue", anamnese: "Dort mal", bilan: "", conseilsAlimentaires: "Moins de café", hygieneDeVie: "", suivi: "", notesLibres: "" }],
  });
  const apres = await api("GET", `/api/clients/${clientId}/notes`);
  note(enreg.status === 201 && enreg.data?.created === 1 && apres.data?.length === (avant.data?.length || 0) + 1, "import : consultation relue enregistrée");
  const importee = (apres.data || []).find((n) => n.motif === "Fatigue");
  note(importee && new Date(importee.createdAt).toISOString().startsWith("2024-03-12"), "import : datée de la consultation d'origine");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Statistiques et emails");
{
  const s = await api("GET", `/api/stats/overview?from=${Date.now() - 30 * 86400000}&to=${Date.now() + 30 * 86400000}`);
  note(s.status === 200 && s.data, "tableau de statistiques");
  const csv = await api("GET", `/api/stats/recettes.csv?from=${Date.now() - 30 * 86400000}&to=${Date.now() + 30 * 86400000}`);
  note(csv.status === 200, "export CSV des recettes");

  const t = await api("GET", "/api/email-templates");
  note(Array.isArray(t.data), "liste des modèles d'email");
  const up = await api("PUT", "/api/email-templates/confirmation", {
    subject: "Votre RDV du {{appointment.date}}",
    bodyHtml: "<p>Bonjour {{client.name}}, rendez-vous le {{appointment.date}} à {{appointment.time}}.</p>",
  });
  note(up.status === 200, "personnalisation d'un modèle");
  const prev = await api("POST", "/api/email-templates/confirmation/preview", {
    subject: "Test {{client.name}}", bodyHtml: "<p>{{client.name}} — {{appointment.date}}</p>",
  });
  note(prev.status === 200 && !String(prev.data?.html || "").includes("{{"), "aperçu : variables substituées");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Double authentification");
{
  // Code TOTP (RFC 6238) calculé comme une application d'authentification.
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const base32 = (s) => {
    let bits = 0, val = 0;
    const out = [];
    for (const ch of s.replace(/\s/g, "").toUpperCase()) {
      val = (val << 5) | B32.indexOf(ch);
      bits += 5;
      if (bits >= 8) { out.push((val >>> (bits - 8)) & 0xff); bits -= 8; }
    }
    return Buffer.from(out);
  };
  const totp = (secret) => {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const h = createHmac("sha1", base32(secret)).update(msg).digest();
    const o = h[h.length - 1] & 15;
    return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
  };

  const prep = await api("POST", "/api/auth/2fa/setup", { password: MDP });
  note(prep.status === 200 && String(prep.data?.otpauthUri).startsWith("otpauth://totp/"), "enrôlement : secret et URI otpauth");
  const act = await api("POST", "/api/auth/2fa/enable", { code: totp(prep.data?.secret || "") });
  const secours = act.data?.backupCodes || [];
  note(act.status === 200 && secours.length === 10, "activation et codes de secours", `${secours.length} codes`);

  await api("POST", "/api/auth/logout");
  const etape1 = await api("POST", "/api/auth/login", { email: EMAIL, password: MDP });
  note(etape1.status === 200 && etape1.data?.twoFactorRequired === true && !etape1.data?.token, "mot de passe seul : pas de session, code demandé");
  const sansSession = await api("GET", "/api/auth/me");
  note(sansSession.status === 401, "aucune session avant le second facteur");
  const faux = await api("POST", "/api/auth/2fa/verify", { challenge: etape1.data?.challenge, code: "000000" });
  note(faux.status === 401, "code faux refusé");
  const etape2 = await api("POST", "/api/auth/2fa/verify", { challenge: etape1.data?.challenge, code: secours[0] });
  note(etape2.status === 200 && etape2.data?.usedBackupCode === true && etape2.data?.backupCodesLeft === 9, "connexion avec un code de secours");
  const reutilise = await api("POST", "/api/auth/2fa/verify", { challenge: etape1.data?.challenge, code: secours[0] });
  note(reutilise.status === 401, "code de secours à usage unique");
  const etat = await api("GET", "/api/auth/2fa");
  note(etat.data?.enabled === true && etat.data?.backupCodesLeft === 9, "état : activée, 9 codes restants");
}

// ─────────────────────────────────────────────────────────────────────────────
section("RGPD");
{
  const exp = await api("GET", "/api/auth/me/export");
  const j = typeof exp.data === "string" ? JSON.parse(exp.data) : exp.data;
  note(exp.status === 200 && j?.counts, "export complet des données");
  note(j?.clients?.length >= 1 && j?.appointments?.length >= 1 && j?.invoices?.length >= 1, "export non vide",
    `${j?.counts?.clients} clients, ${j?.counts?.appointments} RDV, ${j?.counts?.invoices} factures`);
  note(!/passwordHash|totpSecret|totpBackupCodes/.test(JSON.stringify(j?.profile || {})), "aucun secret dans l'export");

  const sansMdp = await api("DELETE", "/api/auth/me", { password: "mauvais", confirm: true });
  note(sansMdp.status === 403, "suppression refusée avec un mauvais mot de passe");
  const sansConfirm = await api("DELETE", "/api/auth/me", { password: MDP });
  note(sansConfirm.status === 400, "suppression refusée sans confirmation explicite");
}

// ─────────────────────────────────────────────────────────────────────────────
section("Cloisonnement entre praticiennes");
{
  // Lot 3c — la seconde praticienne s'inscrit par le lien de parrainage de la première.
  const parrainage = await api("GET", "/api/referral");
  note(/^[A-HJ-NP-Z2-9]{8}$/.test(parrainage.data?.code || "") && String(parrainage.data?.link).includes(`parrain=${parrainage.data?.code}`),
    "parrainage : code et lien personnels");
  const marraine = await fetch(`${B}/api/public/referral/${parrainage.data?.code}`).then((r) => r.json());
  note(marraine?.name === "Camille D.", "parrainage : marraine affichée à l'inscription", marraine?.name);

  const cookieA = cookie;
  cookie = "";
  const b = await api("POST", "/api/auth/register", { email: `intrus-${tag}@example.invalid`, password: MDP, name: "Intrus Test", referralCode: parrainage.data?.code });
  const intrusId = b.data?.user?.id;

  const cli = await api("GET", `/api/clients/${clientId}`);
  note(cli.status === 404, "fiche cliente d'une autre praticienne inaccessible");
  const suiviAutre = await api("GET", `/api/clients/${clientId}/followups`);
  note(suiviAutre.status === 404, "journal de suivi d'une autre praticienne inaccessible");
  const rdv = await api("GET", `/api/appointments/${apptId}`);
  note(rdv.status === 404, "RDV d'une autre praticienne inaccessible");
  const fac = await api("GET", `/api/invoices/${invoiceId}`);
  note(fac.status === 404, "facture d'une autre praticienne inaccessible");
  const doc = await api("GET", `/api/documents/${docId}/download`);
  note(doc.status === 404, "document de santé d'une autre praticienne inaccessible");
  if (progId) { const p = await api("GET", `/api/programmes/${progId}`); note(p.status === 404, "programme d'une autre praticienne inaccessible"); }
  if (packId) { const k = await api("PATCH", `/api/packages/${packId}`, { usedSessions: 9 }); note(k.status === 404, "forfait d'une autre praticienne non modifiable"); }
  const modif = await api("PATCH", `/api/clients/${clientId}`, { firstName: "Piraté" });
  note(modif.status === 404, "fiche cliente d'une autre praticienne non modifiable");
  const adm = await api("GET", "/api/admin/users");
  note(adm.status === 403, "espace admin refusé à une praticienne");

  const cookieB = cookie;
  cookie = cookieA;
  const filleules = await api("GET", "/api/referral");
  note(filleules.data?.referrals?.length === 1 && filleules.data.referrals[0].name === "Intrus T.", "parrainage : filleule rattachée");
  cookie = cookieB;

  await api("DELETE", "/api/auth/me", { password: MDP, confirm: true });
  cookie = cookieA;
  void intrusId;
}

// ─────────────────────────────────────────────────────────────────────────────
section("Suppression du compte de test (RGPD)");
{
  const d = await api("DELETE", "/api/auth/me", { password: MDP, confirm: true });
  note(d.status === 200, "suppression du compte");
  const apres = await api("POST", "/api/auth/login", { email: EMAIL, password: MDP }, { noCookie: true });
  note(apres.status === 401, "connexion impossible après suppression");
}

// ─────────────────────────────────────────────────────────────────────────────
const total = resultats.length, ko = resultats.filter((r) => !r.ok);
console.log(`\n\x1b[1m${"═".repeat(64)}\x1b[0m`);
console.log(`\x1b[1mRÉSULTAT : ${total - ko.length}/${total} tests passés\x1b[0m`);
if (ko.length) {
  console.log(`\n\x1b[31mÉchecs :\x1b[0m`);
  for (const r of ko) console.log(`  • [${r.section}] ${r.label}${r.detail ? " — " + r.detail : ""}`);
}
process.exit(ko.length ? 1 : 0);
