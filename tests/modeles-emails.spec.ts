import { test, expect } from "@playwright/test";
import { FICHIER_SESSION } from "./session";

/** Éditeur des modèles d'e-mails : curseur, étiquettes et aperçu n'existent que dans un navigateur. */
test.use({ storageState: FICHIER_SESSION });
test.beforeEach(async ({ request }) => {
  for (const kind of ["confirmation", "reminder_d1", "relance"]) await request.delete(`/api/email-templates/${kind}`);
  await request.put("/api/email-templates/relance/automation", { data: { enabled: false } });
});

test("ajouter une information à la souris et au clavier, enregistrer, revenir à l'origine", async ({ page }) => {
  await page.goto("/#/app/email-templates");
  const editeur = page.locator("[data-testid=wysiwyg-body] [contenteditable=true]");
  const etiquettes = editeur.locator("[data-var='client.email']");
  const barre = page.getByTestId("bar-unsaved-changes");
  await expect(editeur).not.toContainText("{{");
  await expect(page.frameLocator("[data-testid=preview-iframe]").getByText("Bonjour Marie")).toBeVisible();

  // Entrer dans le texte puis en sortir n'est pas une modification.
  await editeur.getByText("Votre rendez-vous est confirmé.").click();
  await page.getByTestId("input-subject").click();
  await expect(barre).toHaveCount(0);

  await editeur.getByText("Votre rendez-vous est confirmé.").click();
  await page.getByTestId("var-clientemail").click();
  await expect(etiquettes).toHaveCount(1);
  await page.getByTestId("var-clientemail").focus();
  await page.keyboard.press("Enter");
  await expect(etiquettes).toHaveCount(2);
  await expect(page.frameLocator("[data-testid=preview-iframe]").getByText("marie@exemple.fr").first()).toBeVisible();

  await page.getByTestId("input-subject").click();
  await page.keyboard.press("End");
  await page.getByTestId("var-clientname").click();
  await expect(page.getByTestId("input-subject")).toHaveValue(/\[Nom de la cliente\]$/);
  await expect(page.getByTestId("preview-subject")).toContainText("Marie Dupont");

  await page.getByTestId("button-save-bar").click();
  await expect(barre).toHaveCount(0);
  await page.reload();
  await expect(etiquettes).toHaveCount(2);

  await page.getByTestId("button-reset").click();
  await page.getByRole("button", { name: "Revenir au modèle d'origine" }).last().click();
  await expect(etiquettes).toHaveCount(0);
});

test("rappel sans bouton de confirmation : signalé, ajouté en un clic", async ({ page, request }) => {
  await request.put("/api/email-templates/reminder_d1", { data: { subject: "À demain", bodyHtml: "<p>À demain {{client.name}}</p>" } });
  await page.goto("/#/app/email-templates");
  await page.getByTestId("tab-reminder_d1").click();
  await page.getByTestId("button-add-confirm").click();
  await expect(page.getByTestId("notice-confirm-button")).toHaveCount(0);
  await expect(page.frameLocator("[data-testid=preview-iframe]").getByRole("link", { name: "Je confirme ma venue" })).toBeVisible();
});

test("relance : l'interrupteur l'allume et l'arrête", async ({ page }) => {
  await page.goto("/#/app/email-templates");
  await page.getByTestId("tab-relance").click();
  await expect(page.getByTestId("text-followup-state")).toContainText("Arrêtée");
  await page.getByTestId("switch-followup").click();
  await expect(page.getByTestId("text-followup-state")).toContainText("Activée");
  await page.getByTestId("switch-followup").click();
  await expect(page.getByTestId("text-followup-state")).toContainText("Arrêtée");
});
