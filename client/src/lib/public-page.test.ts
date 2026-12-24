import test from "node:test";
import assert from "node:assert/strict";
import {
  COLOR_PRESETS, completeness, contrastRatio, displayBio, mergeDraft, slugError, slugify, socialHref, typeSlug,
} from "./public-page";
import { brandThemeVars, hexToHsl, isPrimaryDarkened, readablePrimary } from "./brand-theme";

test("socialHref — pseudo, @pseudo, domaine nu et URL complète", () => {
  assert.equal(socialHref("instagram", "@marie.naturo"), "https://www.instagram.com/marie.naturo");
  assert.equal(socialHref("instagram", "marie_naturo"), "https://www.instagram.com/marie_naturo");
  assert.equal(socialHref("instagram", "instagram.com/marie"), "https://instagram.com/marie");
  assert.equal(socialHref("facebook", "https://www.facebook.com/cabinet"), "https://www.facebook.com/cabinet");
  assert.equal(socialHref("website", "monsite.fr"), "https://monsite.fr/");
  assert.equal(socialHref("website", "  "), null);
  assert.equal(socialHref("instagram", "pas un pseudo !"), null);
  assert.equal(socialHref("website", "javascript:alert(1)"), null);
});

test("slugify et slugError", () => {
  assert.equal(slugify("Marie Dupré — Naturopathe"), "marie-dupre-naturopathe");
  assert.equal(slugError(slugify("Élodie")), null);
  assert.equal(slugify(`${"a".repeat(59)} bis`), "a".repeat(59), "coupé avant de retirer le tiret de bord");
  assert.equal(typeSlug("Zoé Lé-"), "zoe-le-");
  assert.equal(slugError("ab"), "Au moins 3 caractères.");
  assert.equal(slugError("-abc"), "Ne doit pas commencer ni finir par un tiret.");
});

test("mergeDraft — un champ intact suit le serveur, une saisie en cours reste", () => {
  const before = { bio: "ancienne", city: "", color: "vert", specialties: ["Sommeil"] };
  // Présentation réécrite au téléphone, couleur changée ici : l'ancienne présentation ne revient pas.
  assert.deepEqual(
    mergeDraft({ ...before, specialties: ["Sommeil"], color: "bleu" }, before, { ...before, bio: "nouvelle" }),
    { ...before, bio: "nouvelle", color: "bleu" },
  );
  // Après l'enregistrement, la base est ce qui est parti : le serveur a retiré l'espace, la page est à jour.
  const sent = { ...before, city: "Lyon " };
  const saved = { ...before, city: "Lyon" };
  assert.deepEqual(mergeDraft(sent, sent, saved), saved);
  // Un mot ajouté pendant l'envoi reste à enregistrer.
  assert.deepEqual(mergeDraft({ ...sent, city: "Lyon 3", bio: "autre" }, sent, saved), { ...saved, city: "Lyon 3", bio: "autre" });
});

test("completeness — la bio compte à partir de la longueur recommandée", () => {
  const full = { name: "M", photoUrl: "x", bio: "a".repeat(300), city: "Lyon", specialties: ["Sommeil"] };
  assert.equal(completeness(full).pct, 100);
  const short = completeness({ ...full, bio: "courte" });
  assert.equal(short.pct, 80);
  assert.deepEqual(short.missing.map((m) => m.field), ["bio"]);
});

test("contraste — palettes proposées lisibles, couleur trop claire signalée", () => {
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(contrastRatio("nope", "#ffffff"), null);
  for (const p of COLOR_PRESETS) {
    assert.equal(isPrimaryDarkened(p.primary), false, p.name);
    assert.equal((brandThemeVars(p.primary, p.accent) as any)["--primary-foreground"], "0 0% 100%", p.name);
  }
  for (const claire of ["#7ac74f", "#d4b800", "#e0a030", "#f5f5a0", "#40e0d0", "#ffffff"]) {
    assert.equal(isPrimaryDarkened(claire), true, claire);
    const { h, s } = hexToHsl(claire), dark = readablePrimary(claire);
    assert.deepEqual([dark.h, dark.s], [h, s], "même teinte");
  }
});

test("filets : verts d'origine avec le vert de marque, dans la teinte choisie sinon", () => {
  const vars = (hex?: string) => brandThemeVars(hex) as Record<string, string>;
  assert.equal(vars()["--border"], undefined);
  assert.equal(vars("#186749")["--card-border"], undefined);
  assert.match(vars("#7a2e4f")["--border"], new RegExp(`^${hexToHsl("#7a2e4f").h} `));
});

test("displayBio — paragraphes gardés, lignes vides en trop retirées", () => {
  assert.equal(displayBio(" Un.\n\n\n\nDeux.\nTrois. "), "Un.\n\nDeux.\nTrois.");
  assert.match(displayBio("  "), /^Naturopathe à votre écoute/);
});
