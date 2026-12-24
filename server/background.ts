/**
 * server/background.ts — envois lancés sans faire attendre la réponse : confirmation, avis à la
 * praticienne, message groupé. L'arrêt du serveur les attend, sinon une mise en ligne les perdait.
 */
import { errorSummary } from "./errors";

const running = new Set<Promise<void>>();
let stopping = false;

/** Laisse `task` finir après la réponse. Un échec est journalisé, jamais remonté. */
export function background(label: string, task: Promise<unknown>): void {
  const done: Promise<void> = task
    .then(() => {}, (e) => console.error(`[${label}]`, errorSummary(e)))
    .finally(() => running.delete(done));
  running.add(done);
}

/** Le serveur s'arrête : un long envoi doit s'interrompre entre deux clientes. */
export const isStopping = () => stopping;

/** Annonce l'arrêt et attend tout ce qui est en cours, y compris ce qu'une tâche lance en finissant. */
export async function stopBackground(): Promise<void> {
  stopping = true;
  while (running.size) await Promise.all(running);
}
