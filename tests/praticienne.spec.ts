import { test, expect } from "@playwright/test";
import { FICHIER_SESSION } from "./session";

/**
 * Parcours de la praticienne dans un vrai navigateur.
 *
 * Le compte de démonstration (marie@demo.fr) est créé par le seed au premier démarrage.
 */

const EMAIL = "marie@demo.fr";
const MDP = "demo1234";

async function seConnecter(page: import("@playwright/test").Page) {
  await page.goto("/#/login");
  await page.getByPlaceholder("vous@exemple.fr").fill(EMAIL);
  await page.getByTestId("input-password").fill(MDP);
  await page.getByRole("button", { name: /Se connecter/i }).click();
  // Salutation contextuelle (Bonjour / Bon après-midi / Bonsoir) depuis e8d3a5d.
  await expect(page.getByText(/(Bonjour|Bon après-midi|Bonsoir) Marie/i)).toBeVisible({ timeout: 15_000 });
}

test.describe("Connexion", () => {
  test("un mot de passe correct mène au tableau de bord", async ({ page }) => {
    await seConnecter(page);
    // La salutation est devenue le titre h1 de la page (le sur-titre a été supprimé).
    await expect(page.getByRole("heading", { level: 1, name: /(Bonjour|Bon après-midi|Bonsoir) Marie/i })).toBeVisible();
    await expect(page.getByText(/Prochains rendez-vous/i)).toBeVisible();
  });

  test("un mot de passe erroné affiche une erreur lisible, pas un écran cassé", async ({ page }) => {
    await page.goto("/#/login");
    await page.getByPlaceholder("vous@exemple.fr").fill(EMAIL);
    await page.getByTestId("input-password").fill("mauvais-mot-de-passe");
    await page.getByRole("button", { name: /Se connecter/i }).click();
    await expect(page.getByText(/incorrect|invalide|erreur/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/#\/login/);
  });

  test("une page protégée renvoie vers la connexion quand on n'est pas identifié", async ({ page }) => {
    await page.goto("/#/app/agenda");
    await expect(page).toHaveURL(/#\/login/, { timeout: 10_000 });
  });
});

test.describe("Navigation authentifiée", () => {
  // Session enregistrée par le projet « setup » : aucune reconnexion, donc aucun
  // risque d'épuiser le rate-limiter anti-force-brute (10 tentatives / 15 min / IP).
  test.use({ storageState: FICHIER_SESSION });

  /**
   * `ProtectedRoute` bloquait le rendu sur `isFetching`, donc tout refetch de
   * /api/auth/me démontait l'arbre et réaffichait « Chargement… ». Ici on vérifie
   * qu'une navigation entre pages n'entraîne pas d'écran de chargement persistant.
   */
  test("passer d'une page à l'autre n'affiche pas d'écran de chargement bloquant", async ({ page }) => {
    for (const [lien, attendu] of [
      ["/#/app/clients", /Client/i],
      ["/#/app/agenda", /Agenda|Rendez-vous/i],
      ["/#/app/invoices", /Factures/i],
      ["/#/app/settings", /Réglages|Paramètres/i],
    ] as Array<[string, RegExp]>) {
      await page.goto(lien);
      await expect(page.getByText(/^Chargement…$/)).toHaveCount(0, { timeout: 10_000 });
      await expect(page.locator("body")).toContainText(attendu, { timeout: 10_000 });
    }
  });

  // Au téléphone, « retour » est le geste le plus courant : il ne doit ni perdre une saisie ni sauter une page.
  test("le retour garde la saisie, et ferme une fenêtre sans quitter la page", async ({ page }) => {
    const retour = () => page.evaluate(() => window.history.back());
    await page.goto("/#/app/invoices");
    await expect(page.getByRole("heading", { level: 1, name: /Factures/i })).toBeVisible();
    await page.goto("/#/app/invoices/new");
    const notes = page.locator('[aria-labelledby="invoice-notes"]');
    await notes.fill("Séance du 12 mars");
    await retour();
    await page.getByRole("button", { name: "Rester sur la page" }).click();
    await expect(notes).toHaveValue("Séance du 12 mars");
    await expect(page).toHaveURL(/#\/app\/invoices\/new$/);
    await retour();
    await page.getByRole("button", { name: "Quitter sans enregistrer" }).click();
    await expect(page).toHaveURL(/#\/app\/invoices$/);

    await page.goto("/#/app/clients");
    await page.getByTestId("button-new-client").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await retour();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/app\/clients$/);
  });

  test("une note tapée sur un devis envoyé part avec « Accepté »", async ({ page }) => {
    const devis = await (await page.request.post("/api/invoices", {
      data: { docType: "devis", clientFirstName: "Essai", clientLastName: "Note", clientEmail: "essai-note@example.invalid", items: [{ description: "Bilan", quantity: 1, unitPriceCents: 6000 }] },
    })).json();
    await page.request.patch(`/api/invoices/${devis.id}`, { data: { status: "sent" } });
    await page.goto(`/#/app/invoices/${devis.id}`);
    await page.getByTestId("input-notes").fill("Trois séances");
    await page.getByTestId("button-status-accepted").click();
    await expect(page.getByTestId("text-quote-decision")).toContainText("Accepté le");
    await expect(page.getByTestId("input-notes")).toHaveValue("Trois séances");
    expect((await (await page.request.get(`/api/invoices/${devis.id}`)).json()).notes).toBe("Trois séances");
  });

  test("aucune erreur JavaScript sur les pages principales", async ({ page }) => {
    const erreurs: string[] = [];
    page.on("pageerror", (e) => erreurs.push(`${page.url()} → ${e.message}`));
    for (const lien of ["/#/app", "/#/app/clients", "/#/app/agenda", "/#/app/invoices"]) {
      await page.goto(lien);
      await page.waitForTimeout(600);
    }
    expect(erreurs, erreurs.join("\n")).toEqual([]);
  });
});
