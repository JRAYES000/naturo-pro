/**
 * Arrêt du serveur : les envois lancés sans être attendus finissent, un message groupé s'interrompt
 * entre deux clientes et se reprend. L'arrêt est définitif : le dernier test est celui qui l'annonce.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { background, isStopping, stopBackground } from "./background";
import { remainingRecipients, runBroadcast } from "./routes/broadcasts";
import { broadcastRecipients } from "./broadcast";
import { storage } from "./storage";
import { createTestUser, deleteTestUsers } from "./test-support";

after(deleteTestUsers);
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test("un échec en arrière-plan est journalisé, sans la requête SQL ni ses valeurs", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  background("essai", Promise.reject(Object.assign(new Error("Failed query: insert … params: Léa Martin"), { cause: { code: "ECONNREFUSED" } })));
  await wait(5);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[0], "[essai]");
  assert.doesNotMatch(String(log.mock.calls[0].arguments[1]), /Léa/);
});

test("arrêt : attend les envois en cours, ceux qu'ils lancent, et interrompt un message groupé", async () => {
  const user = await createTestUser({ resendApiKey: "re_test", emailFromAddress: "cabinet@example.invalid" });
  for (const n of ["a", "b", "c"]) await storage.createClient(user.id, { firstName: n, lastName: "R", email: `arret-${n}-${user.id}@example.invalid` } as any);
  const recipients = broadcastRecipients(await storage.listClients(user.id));
  const message = { subject: "Fermeture", body: "Bonjour {prenom}" };
  const b = await storage.createBroadcast({ userId: user.id, ...message, recipientCount: 3 });

  const done: string[] = [];
  background("premier", wait(30).then(() => {
    done.push("premier");
    background("second", wait(30).then(() => done.push("second")));
  }));
  const served: string[] = [];
  let stop: Promise<void> | undefined;
  background("message", runBroadcast(b.id, user, recipients, message, {
    // L'arrêt tombe pendant l'envoi à la première cliente.
    send: async (_cfg, to) => { served.push(to); stop ??= stopBackground(); return { ok: true, id: "x" }; },
    pause: async () => undefined,
  }).then(() => done.push("message")));

  while (!stop) await wait(5);
  assert.equal(isStopping(), true);
  await stop;
  assert.deepEqual([...done].sort(), ["message", "premier", "second"]);

  assert.equal(served.length, 1, "la cliente en cours est servie, pas les suivantes");
  const row = (await storage.getBroadcast(b.id))!;
  assert.deepEqual([row.status, row.sentCount], ["sending", 1]);
  const rest = await remainingRecipients(row);
  assert.deepEqual([rest.alreadySent, rest.recipients.length], [1, 2]);
});
