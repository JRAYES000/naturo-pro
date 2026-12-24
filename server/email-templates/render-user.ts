/**
 * server/email-templates/render-user.ts — modèle de la praticienne, sinon modèle d'origine.
 */
import { storage } from "../storage";
import { errorSummary } from "../errors";
import { getDefaultTemplate, type EmailKind, type TemplateOptions } from "./defaults";
import { renderTemplate, type RenderedTemplate, type TemplateVars } from "./render";

export async function renderUserTemplate(
  userId: number,
  kind: EmailKind,
  vars: TemplateVars,
  opts: TemplateOptions & {
    /** Faux : le modèle enregistré ne convient pas à cet envoi, prendre celui d'origine. */
    accept?: (saved: { subject: string; bodyHtml: string }) => boolean;
  } = {},
): Promise<RenderedTemplate> {
  const { accept, ...rest } = opts;
  // Une lecture en échec ne prive pas la cliente de son e-mail : le texte d'origine part à la place.
  const saved = await storage.getEmailTemplate(userId, kind).catch((e: unknown) => {
    console.warn(`[email-templates] lecture user=${userId} modèle=${kind} : ${errorSummary(e)}`);
    return undefined;
  });
  const source = saved && (!accept || accept(saved)) ? saved : getDefaultTemplate(kind);
  return renderTemplate(source, vars, rest);
}
