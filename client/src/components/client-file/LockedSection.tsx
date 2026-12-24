import { FeatureGateInline } from "@/components/FeatureGate";

/** Onglet réservé à l'abonnement : les données existent toujours, « 0 note » laisserait croire à une perte. */
export function LockedSection({ what, source }: { what: string; source: string }) {
  return (
    <FeatureGateInline
      title="Réservé à l'abonnement"
      description={`${what}. Abonnez-vous pour les rouvrir, ou exportez vos données depuis Paramètres. Un compte gratuit resté 12 mois sans connexion est supprimé avec ses données.`}
      source={source}
    />
  );
}
