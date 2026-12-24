import { useState, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FeatureGateInline } from "@/components/FeatureGate";
import { useAuth } from "@/lib/auth";

/**
 * Bouton d'une fonction de l'abonnement. Sur un compte gratuit, le même bouton porte un cadenas et
 * explique, au lieu de mener à une erreur ou à une page de vente.
 */
export function PaidAction({ feature, label, children, ...button }: ButtonProps & {
  /** Nom de la fonction, en début de phrase : « La note de consultation ». */
  feature: string;
  label: string;
  /** Le vrai bouton, pour un compte abonné ou en essai. */
  children: ReactNode;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (user?.hasFullAccess !== false) return <>{children}</>;
  return (
    <>
      <Button {...button} variant="outline" onClick={() => setOpen(true)}><Lock /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>{feature} fait partie de l'abonnement.</DialogDescription>
          </DialogHeader>
          <FeatureGateInline
            title="Inclus dans Naturo Pro"
            description="Notes de consultation, factures et suivi de vos clientes, sans engagement."
            source="agenda"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
