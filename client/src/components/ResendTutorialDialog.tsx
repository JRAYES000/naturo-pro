import { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { ExternalLink } from "lucide-react";
import { Notice } from "@/components/Notice";

/**
 * Pop-up tutoriel Resend pour les praticiennes peu à l'aise avec l'informatique.
 * Affiche un guide pas-à-pas pour créer un compte Resend, vérifier le domaine,
 * et récupérer la clé API.
 */
export function ResendTutorialDialog({ trigger }: { trigger: ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Obtenir votre clé Resend
          </DialogTitle>
          <DialogDescription>
            Resend est le service qui envoie les e-mails de rappel à vos clientes.
            Sa formule gratuite suffit à la plupart des cabinets. Elle est limitée par mois et par jour :
            vérifiez les deux sur resend.com avant un message groupé à toutes vos clientes.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 mt-2 text-sm">
          {/* Étape 1 */}
          <Step
            num={1}
            title="Créez votre compte Resend"
          >
            <p>
              Rendez-vous sur{" "}
              <a
                href="https://resend.com/signup"
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline inline-flex items-center gap-1 text-heading"
              >
                resend.com/signup <ExternalLink className="h-3 w-3" />
              </a>{" "}
              et inscrivez-vous avec votre e-mail professionnel. Vous pouvez aussi
              vous connecter avec Google ou GitHub si c'est plus simple.
            </p>
            <p className="text-xs text-muted-foreground">
              La formule gratuite ne demande pas de carte bancaire.
            </p>
          </Step>

          {/* Étape 2 */}
          <Step
            num={2}
            title="Ajoutez votre domaine d'envoi"
          >
            <p>
              Dans le menu de gauche, cliquez sur <strong>Domains</strong>, puis sur le bouton{" "}
              <strong>Add Domain</strong> en haut à droite. Saisissez votre nom de domaine
              (ex. : <code className="bg-secondary px-1 rounded-sm text-xs">moncabinet.fr</code>).
            </p>
            <p className="text-xs text-muted-foreground">
              Si vous n'avez pas encore de domaine, vous pouvez en acheter un sur OVH, Gandi
              ou Hostinger (environ 10&nbsp;€/an). Sans domaine à vous, laissez la clé vide : les confirmations partent alors avec
              l'adresse de Naturo Pro, à votre nom. Les rappels automatiques, eux, demandent une clé.
            </p>
          </Step>

          {/* Étape 3 */}
          <Step
            num={3}
            title="Vérifiez votre domaine (DNS)"
          >
            <p>
              Resend va vous afficher 3 lignes à copier dans la zone DNS de votre domaine
              (chez OVH, Gandi, Hostinger…). Ce sont des enregistrements de type{" "}
              <strong>TXT</strong>, <strong>MX</strong> et <strong>CNAME</strong>.
            </p>
            <p>
              Allez dans l'espace client de votre hébergeur, trouvez la rubrique
              « Zone DNS » ou « Gérer les DNS », et ajoutez les 3 lignes telles quelles.
              Sauvegardez, puis revenez sur Resend et cliquez sur <strong>Verify DNS Records</strong>.
            </p>
            <p className="text-xs text-muted-foreground">
              La vérification peut prendre de quelques minutes à quelques heures.
              Si vous bloquez, contactez le support de votre hébergeur : c'est une
              demande très classique pour lui.
            </p>
          </Step>

          {/* Étape 4 */}
          <Step
            num={4}
            title="Créez votre clé API"
          >
            <p>
              Une fois le domaine vérifié (statut vert « Verified »), allez dans le menu{" "}
              <strong>API Keys</strong> à gauche, puis cliquez sur{" "}
              <strong>Create API Key</strong>.
            </p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>Name</strong> : mettez ce que vous voulez, par exemple{" "}
                <em>Naturo Pro</em>.
              </li>
              <li>
                <strong>Permission</strong> : choisissez{" "}
                <strong>Sending access</strong> (envoi seulement, plus sûr).
              </li>
              <li>
                <strong>Domain</strong> : laissez sur « All domains » ou choisissez le
                domaine que vous venez de vérifier.
              </li>
            </ul>
            <p>
              Cliquez sur <strong>Add</strong>. Resend affiche une clé qui commence par{" "}
              <code className="bg-secondary px-1 rounded-sm text-xs">re_...</code>.
            </p>
            <Notice tone="warning">
              Copiez cette clé immédiatement et collez-la dans Naturo Pro. Resend ne vous la remontrera
              jamais. Si vous la perdez, il faudra en créer une nouvelle.
            </Notice>
          </Step>

          {/* Étape 5 */}
          <Step
            num={5}
            title="Collez la clé dans Naturo Pro"
          >
            <p>
              Revenez sur cette page (Paramètres, section E-mails et rappels) et collez la clé dans le
              champ <strong>Clé Resend</strong>. Renseignez aussi votre adresse
              d'expéditeur (ex.&nbsp;:{" "}
              <code className="bg-secondary px-1 rounded-sm text-xs">noreply@moncabinet.fr</code>),
              activez les interrupteurs, et cliquez sur <strong>Enregistrer</strong>. C'est tout&nbsp;!
            </p>
            <p className="text-xs text-muted-foreground">
              À partir de maintenant, vos clientes recevront automatiquement leur rappel
              la veille de chaque rendez-vous, et vous recevrez votre récapitulatif chaque matin.
            </p>
          </Step>

          {/* Bloc aide */}
          <Notice title="Besoin d'aide ?">
            Si vous bloquez à une étape, écrivez au support de Resend (en anglais)
            à <strong>support@resend.com</strong>. Vous pouvez aussi demander à votre
            hébergeur web de configurer les DNS pour vous.
          </Notice>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Step({
  num,
  title,
  children,
}: {
  num: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <div
        className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center font-bold bg-primary text-primary-foreground"
      >
        {num}
      </div>
      <div className="flex-1 space-y-2">
        <h3 className="pt-1.5 text-base">{title}</h3>
        <div className="space-y-2 text-sm leading-relaxed">{children}</div>
      </div>
    </div>
  );
}
