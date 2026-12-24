/**
 * Prévient la praticienne qu'une cliente a écrit quelque chose pour elle. Rien de santé dans
 * l'e-mail : ni la réponse, ni la remarque, seulement où la lire.
 */
import { getSystemEmailConfig } from "../../email";
import { errorSummary } from "../../errors";
import { renderPractitionerNotice } from "../../public-documents";
import { appUrl } from "../../app-url";
import { storage } from "../../storage";
import { sendToPractitioner } from "./email-sending";

type NoticeKind = "questionnaire" | "releve";

export function renderClientActivityNotice(kind: NoticeKind, clientName: string, url: string) {
  const subject = kind === "questionnaire" ? "Un questionnaire rempli vous attend" : "Une cliente vous a laissé une remarque";
  const intro = kind === "questionnaire"
    ? `${clientName || "Une cliente"} a rempli le questionnaire que vous lui avez envoyé.`
    : `${clientName || "Une cliente"} a ajouté une remarque au relevé de son programme.`;
  const outro = "Pour protéger ses données de santé, le contenu se lit seulement dans Naturo Pro.";
  return renderPractitionerNotice({ subject, lines: ["Bonjour,", intro, outro], linkUrl: url, linkLabel: "Ouvrir Naturo Pro" });
}

/** Sans attendre ni faire échouer la réponse à la cliente. */
export function notifyPractitioner(userId: number, clientId: number | null, kind: NoticeKind): void {
  void (async () => {
    const [user, client] = await Promise.all([storage.getSessionUser(userId), clientId ? storage.getClient(clientId) : null]);
    const url = `${appUrl()}/#${client ? `/app/clients/${client.id}` : "/app/anamnese"}`;
    const mail = renderClientActivityNotice(kind, client ? `${client.firstName} ${client.lastName}`.trim() : "", url);
    await sendToPractitioner(user, mail, `notice ${kind}`, getSystemEmailConfig());
  })().catch((e) => console.error(`[notice] user=${userId} ${kind} :`, errorSummary(e)));
}
