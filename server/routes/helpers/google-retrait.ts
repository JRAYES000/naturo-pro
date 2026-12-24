/**
 * Retire un rendez-vous de Google Agenda. L'identifiant de l'événement n'est effacé que si Google a
 * bien supprimé : après un échec, le perdre laisserait un événement que plus rien ne pourrait retirer.
 */
import { storage } from "../../storage";
import { syncApptToGoogle } from "./google-sync";

export async function retirerDeGoogle(
  userId: number,
  appt: { id: number; googleEventId?: string | null },
  sync: typeof syncApptToGoogle = syncApptToGoogle,
): Promise<boolean> {
  if (!appt.googleEventId) return true;
  if ((await sync("delete", userId, appt)) !== null) return false;
  await storage.updateAppointment(appt.id, { googleEventId: null });
  return true;
}
