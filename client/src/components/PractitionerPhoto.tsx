import { useState } from "react";
import { cn } from "@/lib/utils";

/** Portrait rond, ou l'initiale si la photo manque ou ne se charge pas (adresse externe bloquée). */
export function PractitionerPhoto({ name, photoUrl, className }: { name: string; photoUrl?: string | null; className?: string }) {
  // L'adresse en échec, pas un booléen : une nouvelle photo a de nouveau sa chance.
  const [failed, setFailed] = useState<string | null>(null);
  if (photoUrl && photoUrl !== failed) {
    return <img src={photoUrl} alt={name} className={cn("shrink-0 rounded-full object-cover", className)} onError={() => setFailed(photoUrl)} />;
  }
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground", className)}
      aria-hidden="true" data-testid="photo-initial"
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
