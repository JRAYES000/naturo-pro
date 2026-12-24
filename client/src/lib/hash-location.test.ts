import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { navigate } from "./hash-location";

let entries: string[];
const saved = { location: (globalThis as any).location, history: (globalThis as any).history };

beforeEach(() => {
  entries = ["https://app.exemple.fr/"];
  const g = globalThis as any;
  g.HashChangeEvent = class extends Event { constructor(type: string) { super(type); } };
  g.dispatchEvent = () => true;
  Object.defineProperty(g, "location", { configurable: true, get: () => new URL(entries[entries.length - 1]) });
  g.history = {
    pushState: (_s: unknown, _t: string, url: string) => { entries.push(url); },
    replaceState: (_s: unknown, _t: string, url: string) => { entries[entries.length - 1] = url; },
  };
});
afterEach(() => {
  const g = globalThis as any;
  Object.defineProperty(g, "location", { configurable: true, writable: true, value: saved.location });
  g.history = saved.history;
});

test("les paramètres d'une page ne suivent pas sur la page d'après", () => {
  navigate("/app/invoices/new?fromAppointment=12");
  assert.equal(entries.at(-1), "https://app.exemple.fr/?fromAppointment=12#/app/invoices/new");
  navigate("/app/invoices/new");
  assert.equal(entries.at(-1), "https://app.exemple.fr/#/app/invoices/new");
  assert.equal(entries.length, 3, "la page précédente garde son adresse pour le bouton Retour");
});

test("replace remplace l'entrée au lieu d'en ajouter une", () => {
  navigate("/login", { replace: true });
  assert.deepEqual(entries, ["https://app.exemple.fr/#/login"]);
});
