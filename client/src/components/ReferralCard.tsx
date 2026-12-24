/**
 * ReferralCard — parrainage : lien personnel à transmettre à une consœur et suivi
 * des praticiennes inscrites grâce à lui.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gift, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadError } from "@/components/LoadError";
import { useCopy } from "@/hooks/use-copy";
import { formatDateCabinet } from "@/lib/format";

interface ReferralData {
  code: string;
  link: string;
  referrals: Array<{ name: string; createdAt: number; status: string; rewarded?: boolean }>;
}

export function ReferralCard() {
  const copyText = useCopy();
  const { data, error, refetch } = useQuery<ReferralData>({ queryKey: ["/api/referral"] });
  const [copied, setCopied] = useState(false);
  if (error) return <LoadError what="votre lien de parrainage" error={error} onRetry={refetch} />;
  if (!data) return null;

  async function copy() {
    if (!(await copyText(data!.link, "Lien de parrainage copié"))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="card-naturo space-y-3" data-testid="section-referral">
      <div className="flex items-center gap-2">
        <Gift className="h-5 w-5 text-heading" aria-hidden="true" />
        <h3 className="text-lg">Parrainage</h3>
      </div>
      <p className="max-w-[75ch] text-sm text-muted-foreground">
        Recommandez Naturo Pro à une consœur avec votre lien d'inscription. Quand elle s'abonne, vous recevez
        chacune un mois offert : déduit de la prochaine facture pour une abonnée, ajouté à l'accès complet sinon.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input readOnly value={data.link} onFocus={(e) => e.currentTarget.select()} className="font-mono text-sm" aria-label="Votre lien de parrainage" data-testid="input-referral-link" />
        <Button variant="outline" onClick={copy} className="shrink-0" data-testid="button-copy-referral">
          {copied ? <Check /> : <Copy />} {copied ? "Copié" : "Copier"}
        </Button>
      </div>
      {data.referrals.length > 0 ? (
        <ul className="space-y-1 text-sm" data-testid="list-referrals">
          {data.referrals.map((r, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-x-3">
              <span>{r.name} · inscrite le {formatDateCabinet(r.createdAt)}</span>
              <span className="text-muted-foreground">{r.status}{r.rewarded ? " · mois offert" : ""}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Aucune consœur inscrite avec votre lien pour l'instant.</p>
      )}
    </div>
  );
}
