/**
 * server/routes/profile.test.ts — enregistrement du profil : messages, longueurs, ville, adresse
 * de page, clés chiffrées et liste de démarrage.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { users } from "@shared/schema-active";
import { db, storage, sealPlainUserKeys } from "../storage";
import { registerProfileRoutes } from "./profile";
import { createTestUser, deleteTestUsers, startTestApp } from "../test-support";
import { EXAMPLE_HOURS, EXAMPLE_SERVICES } from "@shared/account";

let app: Awaited<ReturnType<typeof startTestApp>>;
before(async () => { app = await startTestApp(registerProfileRoutes); });
after(async () => { await app.close(); await deleteTestUsers(); });

const patcher = async (u: { id: number }) => {
  const call = await app.as(u);
  return (body: object) => call("PATCH", "/api/profile", body);
};

test("un refus nomme le champ, sans recopier la saisie", async () => {
  const save = await patcher(await createTestUser());
  const cases: [object, string, string][] = [
    [{ googleReviewUrl: "g.page/moi" }, "Lien d'avis Google : lien incomplet, il doit commencer par https://.", "googleReviewUrl"],
    [{ emailFromAddress: "contact@" }, "Adresse d'expéditeur : adresse incomplète ou mal écrite.", "emailFromAddress"],
    [{ name: "  " }, "Nom affiché : à remplir.", "name"],
    [{ phone: "0".repeat(58) }, "Téléphone : 50 caractères au maximum.", "phone"],
    [{ googleReviewUrl: `https://google.com/${"a".repeat(600)}` }, "Lien d'avis Google : lien trop long, utilisez le lien court donné par Google.", "googleReviewUrl"],
    [{ bio: "a".repeat(5001) }, "Présentation : 5000 caractères au maximum.", "bio"],
  ];
  for (const [body, message, field] of cases) {
    const r = await save(body);
    assert.deepEqual([r.status, r.data.message, r.data.field], [400, message, field]);
  }
});

test("un ancien texte trop long n'empêche pas d'enregistrer le reste", async () => {
  const bio = "a".repeat(6000);
  const save = await patcher(await createTestUser({ bio }));
  assert.equal((await save({ bio, city: "Lyon" })).status, 200);
});

test("ville : exigée pour mettre la page en ligne, pas pour compléter une page déjà en ligne", async () => {
  const online = await patcher(await createTestUser({ publicPageEnabled: true }));
  assert.equal((await online({ publicPageEnabled: true, bio: "Bonjour" })).status, 200);
  const offline = await patcher(await createTestUser({ publicPageEnabled: false }));
  assert.equal((await offline({ publicPageEnabled: true })).data.field, "city");
  assert.equal((await offline({ publicPageEnabled: true, city: "Lyon" })).status, 200);
});

test("date de la page publique : seul un vrai changement la déplace", async () => {
  const u = await createTestUser({ bio: "Bonjour", instagram: null, publicPageUpdatedAt: 5 });
  const save = await patcher(u);
  const date = async () => (await storage.getUserById(u.id))!.publicPageUpdatedAt;
  await save({ name: u.name, bio: "Bonjour", instagram: null, specialties: [], billingCity: "Lyon", themePreference: "dark" });
  assert.equal(await date(), 5);
  await save({ bio: "Bonsoir" });
  assert.ok((await date())! > 5);
});

test("changer l'adresse de sa page : l'ancienne mène toujours à elle, et à personne d'autre", async () => {
  const u = await createTestUser();
  const old = u.slug, next = `${u.slug}-neuf`;
  const save = await patcher(u);
  assert.equal((await save({ slug: next })).status, 200);
  const found = (await storage.getUserBySlug(old))!;
  assert.deepEqual([found.id, found.slug], [u.id, next], "le compte trouvé porte l'adresse actuelle");
  const other = await createTestUser();
  assert.equal((await (await patcher(other))({ slug: old })).status, 409);
  // Sa propriétaire peut y revenir, puis repartir.
  for (const slug of [old, next, old]) assert.equal((await save({ slug })).status, 200);
  assert.equal((await storage.getUserBySlug(next))!.slug, old);
  const light = (await storage.getUserBySlugLight(next))!;
  assert.deepEqual([light.id, light.slug, "photoUrl" in light, "billingLogoBase64" in light], [found.id, old, false, false]);
  assert.equal(await storage.getUserBySlugLight("aucune-page-ici"), undefined);
});

test("clés Stripe et Resend : chiffrées en base, lisibles par le code, retirées avec null", async () => {
  const u = await createTestUser();
  const save = await patcher(u);
  const raw = async () => (await db.select().from(users).where(eq(users.id, u.id)))[0];
  const r = await save({ stripeSecretKey: " sk_test_abc ", resendApiKey: "re_abc", emailFromAddress: "moi@example.invalid" });
  assert.deepEqual([r.data.user.stripeMode, r.data.user.hasResendApiKey], ["test", true]);
  assert.ok(!r.text.includes("sk_test_abc"));
  assert.match((await raw()).stripeSecretKey, /^v1\./);
  assert.match((await raw()).resendApiKey, /^v1\./);
  const read = (await storage.getUserBySlug(u.slug))!;
  assert.deepEqual([read.stripeSecretKey, read.resendApiKey], ["sk_test_abc", "re_abc"]);
  assert.equal((await storage.listUsersWithEmailConfig()).find((x) => x.id === u.id)!.resendApiKey, "re_abc");
  await save({ stripeSecretKey: "" });
  assert.equal((await storage.getUserById(u.id))!.stripeSecretKey, "sk_test_abc", "un champ vide ne retire rien");
  await save({ stripeSecretKey: null });
  assert.equal((await raw()).stripeSecretKey, null);
  assert.equal((await save({ resendApiKey: "r".repeat(151) })).data.field, "resendApiKey");

  // Clé enregistrée avant le chiffrement : lue telle quelle, puis chiffrée au démarrage.
  await db.update(users).set({ stripeSecretKey: "rk_live_ancienne" }).where(eq(users.id, u.id));
  assert.equal((await storage.getUserById(u.id))!.stripeSecretKey, "rk_live_ancienne");
  assert.ok((await sealPlainUserKeys()) >= 1);
  assert.match((await raw()).stripeSecretKey, /^v1\./);
  assert.equal((await storage.getUserById(u.id))!.stripeSecretKey, "rk_live_ancienne");
});

test("liste de démarrage : les exemples de l'inscription ne cochent rien", async () => {
  const u = await createTestUser();
  for (const s of EXAMPLE_SERVICES) await storage.createCategory({ userId: u.id, ...s } as any);
  await storage.replaceAvailability(u.id, EXAMPLE_HOURS.map((h) => ({ userId: u.id, ...h })) as any);
  const steps = async () => (await (await app.as(u))("GET", "/api/onboarding/checklist")).data.steps;
  let s = await steps();
  assert.deepEqual([s.prestation, s.disponibilites, s.client], [false, false, false]);
  const [first] = await storage.listCategories(u.id);
  await storage.updateCategory(first.id, { priceCents: 6500 });
  await storage.replaceAvailability(u.id, [{ userId: u.id, dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }] as any);
  s = await steps();
  assert.deepEqual([s.prestation, s.disponibilites], [true, true]);
  await storage.updateUser(u.id, { onboardingChecklistHiddenAt: 1 } as any);
  assert.deepEqual(await steps(), {});
});
