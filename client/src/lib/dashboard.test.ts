import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getPeriodeRange, getComparison, getPeriodeLabel, deltaPct, apptsToClose, billingTodo, withDashboardNote,
  groupByDay, dayHeading, untilLabel,
} from "./dashboard";
import type { InvoiceRow } from "./invoices-list";

const NOW = new Date(2026, 9, 19, 12).getTime();
const H = 3600000;
const DAY = 86400000;

test("périodes : minuit au cabinet, comparaison à durée égale", () => {
  const now = Date.UTC(2026, 9, 19, 10); // midi à Paris
  assert.deepEqual(getPeriodeRange("mois_courant", now), { from: Date.UTC(2026, 8, 30, 22), to: Date.UTC(2026, 9, 31, 23) - 1 });
  assert.equal(getPeriodeLabel("mois_courant", now), "octobre 2026");
  assert.deepEqual(getComparison("mois_courant", now), { from: Date.UTC(2026, 7, 31, 22), to: Date.UTC(2026, 8, 19, 22) - 1, label: "par rapport à la période du 1er au 19 septembre" });
  assert.equal(getComparison("mois_courant", Date.UTC(2026, 9, 1, 10)).label, "par rapport au 1er septembre");
  assert.equal(getComparison("mois_dernier", now).label, "par rapport à août");
  assert.deepEqual(getComparison("annee", now), { from: Date.UTC(2024, 11, 31, 23), to: Date.UTC(2025, 9, 19, 10), label: "par rapport à 2025, à la même date" });
  // 00 h 30 le 1er janvier à Paris, encore le 31 décembre en temps universel.
  assert.equal(getPeriodeLabel("mois_courant", Date.UTC(2026, 11, 31, 23, 30)), "janvier 2027");
});

test("deltaPct : base nulle = pas de comparaison", () => {
  assert.equal(deltaPct(150, 100), 50);
  assert.equal(deltaPct(50, 100), -50);
  assert.equal(deltaPct(10, 0), null);
});

test("RDV à marquer terminés : confirmés et finis seulement, plus récent d'abord", () => {
  const appts = [
    { id: 1, startAt: NOW - 3 * H, endAt: NOW - 2 * H, status: "confirmed" },
    { id: 2, startAt: NOW - 30 * H, endAt: NOW - 29 * H, status: "confirmed" },
    { id: 3, startAt: NOW - 3 * H, endAt: NOW - 2 * H, status: "completed" },
    { id: 4, startAt: NOW - 30 * 60000, endAt: NOW + 30 * 60000, status: "confirmed" },
    { id: 5, startAt: NOW - 3 * H, endAt: NOW - 2 * H, status: "cancelled" },
  ];
  assert.deepEqual(apptsToClose(appts, NOW).map((a) => a.id), [1, 2]);
});

test("factures en retard et brouillons : ni devis, ni échéance du jour ; sans échéance, 30 jours après l'émission", () => {
  const inv = [
    { id: 1, status: "issued", dueDate: NOW - DAY, totalCents: 6000, prepaidCents: 1000 },
    { id: 2, status: "sent", dueDate: NOW, totalCents: 6000 },
    { id: 3, status: "paid", dueDate: NOW - DAY, totalCents: 6000 },
    { id: 4, status: "sent", dueDate: NOW - DAY, docType: "devis", totalCents: 6000 },
    { id: 5, status: "issued", dueDate: null, issueDate: NOW - 40 * DAY, totalCents: 2000 },
    { id: 6, status: "draft" },
    { id: 7, status: "draft", docType: "devis" },
  ].map((i) => ({ issueDate: NOW - 2 * DAY, number: "x", ...i })) as unknown as InvoiceRow[];
  assert.deepEqual(billingTodo(inv, NOW), { lateCount: 2, lateCents: 7000, draftCount: 1 });
});

test("note à soi-même : seule la note change dans la session", () => {
  assert.deepEqual(withDashboardNote({ user: { id: 1, plan: "pro", dashboardNote: "avant" } }, "après"), { user: { id: 1, plan: "pro", dashboardNote: "après" } });
  assert.deepEqual(withDashboardNote({ user: { id: 1 } }, ""), { user: { id: 1, dashboardNote: null } });
  assert.equal(withDashboardNote(null, "x"), null);
});

test("groupByDay et intitulés de jour", () => {
  const items = [{ startAt: NOW + H }, { startAt: NOW + 2 * H }, { startAt: NOW + DAY }, { startAt: NOW + 3 * DAY }];
  assert.deepEqual(groupByDay(items).map((g) => g.items.length), [2, 1, 1]);
  assert.equal(dayHeading(NOW + H, NOW), "Aujourd'hui");
  assert.equal(dayHeading(NOW + DAY, NOW), "Demain");
  assert.match(dayHeading(NOW + 3 * DAY, NOW), /jeudi 22 octobre/);
  assert.equal(dayHeading(Date.UTC(2027, 0, 1, 10), NOW), "vendredi 1er janvier");
  // 22 h 30 UTC : déjà le lendemain au cabinet, quel que soit le fuseau du poste.
  assert.equal(dayHeading(Date.UTC(2026, 9, 19, 22, 30), Date.UTC(2026, 9, 19, 10)), "Demain");
});

test("untilLabel", () => {
  assert.equal(untilLabel(NOW + 25 * 60000, NOW + H, NOW), "dans 25 min");
  assert.equal(untilLabel(NOW + 125 * 60000, NOW + 3 * H, NOW), "dans 2 h 05");
  assert.equal(untilLabel(NOW + 2 * H, NOW + 3 * H, NOW), "dans 2 h");
  assert.equal(untilLabel(NOW - 60000, NOW + H, NOW), "en cours");
});
