import { test } from "node:test";
import assert from "node:assert/strict";
import { styleReady } from "./style-ready";

/** Page d'essai : une feuille de style (ou aucune), et de quoi annoncer un chargement. */
function page(link: { sheet: object | null } | null) {
  const style = Object.assign(new EventTarget(), link);
  const win = Object.assign(new EventTarget(), { document: { querySelector: () => link && style } });
  let done = false;
  styleReady(win as any).then(() => { done = true; });
  const settled = async () => { await new Promise((ok) => setImmediate(ok)); return done; };
  return { style, win, settled };
}

test("styleReady : feuille déjà là, ou absente en développement", async () => {
  assert.equal(await page({ sheet: {} }).settled(), true);
  assert.equal(await page(null).settled(), true);
});

test("styleReady : attend la feuille en route", async () => {
  const p = page({ sheet: null });
  assert.equal(await p.settled(), false);
  p.style.dispatchEvent(new Event("load"));
  assert.equal(await p.settled(), true);
});

test("styleReady : une feuille en échec ne bloque pas l'application", async () => {
  const p = page({ sheet: null });
  p.style.dispatchEvent(new Event("error"));
  assert.equal(await p.settled(), false);
  p.win.dispatchEvent(new Event("load"));
  assert.equal(await p.settled(), true);
});
