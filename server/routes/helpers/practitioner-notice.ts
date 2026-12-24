/**
 * Prévient la praticienne qu'une cliente a écrit quelque chose pour elle. Rien de santé dans
 * l'e-mail : ni la réponse, ni la remarque, seulement où la lire.
 */
import { getSystemEmailConfig, sendEmail } from "../../email";
import { emailButtons, emailShell, FOOTER_SYSTEM } from "../../email-templates/defaults";
import { errorSummary } from "../../errors";
import { escapeHtml } from "../../html-shell";
import { appUrl } from "../../app-url";
import { storage } from "../../storage";

type NoticeKind = "questionnaire" | "releve";

export function renderPractitionerNotice(kind: NoticeKind, clientName: string, url: string) {
  const subject = kind === "questionnaire" ? "Un questionnaire rempli vous attend" : "Une cliente vous a laissé une remarque";
  const intro = kind === "questionnaire"
    ? `${clientName || "Une cliente"} a rempli le questionnaire que vous lui avez envoyé.`
    : `${clientName || "Une cliente"} a ajouté une remarque au relevé de son programme.`;
  const outro = "Pour protéger ses données de santé, le contenu se lit seulement dans Naturo Pro.";
  return {
    subject,
    text: ["Bonjour,", "", intro, outro, "", `Ouvrir Naturo Pro : ${url}`].join("\n"),
    html: emailShell(subject, `<p>Bonjour,</p><p>${escapeHtml(intro)}</p><p>${outro}</p>${emailButtons({ href: url, label: "Ouvrir Naturo Pro" })}`, { footer: FOOTER_SYSTEM }),
  };
}

/** Sans attendre ni faire échouer la réponse à la cliente. */
export function notifyPractitioner(userId: number, clientId: number | null, kind: NoticeKind): void {
  void (async () => {
    const [user, client, cfg] = [await storage.getUserById(userId), clientId ? await storage.getClient(clientId) : null, getSystemEmailConfig()];
    if (!user?.email || !cfg) return;
    const url = `${appUrl()}/#${client ? `/app/clients/${client.id}` : "/app/anamnese"}`;
    const mail = renderPractitionerNotice(kind, client ? `${client.firstName} ${client.lastName}`.trim() : "", url);
    const r = await sendEmail(cfg, user.email, mail.subject, mail.html, mail.text);
    if (!r.ok) console.error(`[notice] user=${userId} ${kind} : ${r.error}`);
  })().catch((e) => console.error(`[notice] user=${userId} ${kind} :`, errorSummary(e)));
}
