// Formulaire et libellés d'un forfait. Séparé de la page pour être testé sans DOM.
import { z } from "zod";

export const packageFormSchema = z.object({
  clientId: z.string().min(1, "Choisissez une cliente."),
  name: z.string().trim().min(1, "Donnez un nom au forfait.").max(255),
  totalSessions: z.number({ invalid_type_error: "Indiquez le nombre de séances." }).int("Nombre entier.").positive("Au moins une séance."),
  usedSessions: z.number({ invalid_type_error: "Indiquez un nombre, 0 si aucune." }).int("Nombre entier.").min(0),
  priceCents: z.number().int().min(0).nullable(),
  notes: z.string().max(5000),
}).refine((v) => v.usedSessions <= v.totalSessions, { path: ["usedSessions"], message: "Pas plus que le nombre de séances du forfait." });
export type PackageForm = z.infer<typeof packageFormSchema>;

/** Corps d'une modification. La cliente n'en fait pas partie : un forfait ne change pas de titulaire. */
export const packageUpdateBody = ({ name, totalSessions, usedSessions, priceCents, notes }: PackageForm) =>
  ({ name, totalSessions, usedSessions, priceCents: priceCents ?? 0, notes: notes || null });

export const isUsedUp = ({ usedSessions, totalSessions }: { usedSessions: number; totalSessions: number }): boolean => usedSessions >= totalSessions;

export function remainingLabel({ usedSessions, totalSessions }: { usedSessions: number; totalSessions: number }): string {
  const left = Math.max(0, totalSessions - usedSessions);
  const plural = left > 1 ? "s" : "";
  return `${left || "Aucune"} séance${plural} restante${plural} sur ${totalSessions}`;
}
