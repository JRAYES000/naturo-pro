import { AppLayout } from "@/components/AppLayout";
import { Loading } from "@/components/Loading";

/** Écran d'attente d'une page privée : le menu reste en place, seul le contenu se charge. */
export default function AppShell() {
  return <AppLayout><Loading label="Chargement…" /></AppLayout>;
}
