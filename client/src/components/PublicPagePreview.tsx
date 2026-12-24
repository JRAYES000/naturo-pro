import { EyeOff, MapPin } from "lucide-react";
import { practitionerTitle, titleCase } from "@shared/display-name";
import { practiceAddress } from "@shared/appointment-place";
import { SocialLinks } from "@/components/SocialLinks";
import { PractitionerPhoto } from "@/components/PractitionerPhoto";
import { brandThemeVars } from "@/lib/brand-theme";
import { displayBio } from "@/lib/public-page";

/**
 * Aperçu miniature de la page publique, dans l'éditeur. Mêmes couleurs calculées et mêmes textes de
 * repli que la vraie page (PublicPage.tsx).
 */
export function PublicPagePreview({
  name, bio, photoUrl, city, address, specialties = [], primaryColor, accentColor, instagram, facebook, websiteUrl, offline,
}: {
  name?: string; bio?: string; photoUrl?: string; city?: string; address?: string; specialties?: string[];
  primaryColor?: string; accentColor?: string; instagram?: string; facebook?: string; websiteUrl?: string; offline?: boolean;
}) {
  const displayName = titleCase(name ?? "") || "Votre nom";
  const location = practiceAddress({ address, city: city ? titleCase(city) : null });

  return (
    <div className="theme-clair overflow-hidden rounded-lg border border-border bg-background text-foreground" style={brandThemeVars(primaryColor, accentColor)} data-testid="public-page-preview">
      {offline && (
        <p className="flex items-center gap-1.5 bg-muted px-4 py-1.5 text-xs font-bold text-muted-foreground" data-testid="text-preview-offline">
          <EyeOff className="h-3 w-3" aria-hidden="true" /> Hors ligne : visible par vous seule
        </p>
      )}
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <span className="truncate text-sm font-bold">{displayName}</span>
        <span className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-bold text-primary-foreground">Prendre rendez-vous</span>
      </div>

      <div className="flex items-center gap-4 p-4">
        <PractitionerPhoto name={displayName} photoUrl={photoUrl} className="h-16 w-16 text-2xl" />
        <div className="min-w-0">
          <p className="break-words text-base font-bold leading-tight text-primary">{displayName}</p>
          <p className="text-xs font-semibold">{practitionerTitle(city)}</p>
          {location && (
            <p className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground">
              <MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" /> {location}
            </p>
          )}
        </div>
      </div>

      <div className="px-4 pb-4">
        <p className="line-clamp-4 whitespace-pre-line text-xs leading-relaxed">{displayBio(bio)}</p>
        {specialties.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Spécialités">
            {specialties.slice(0, 6).map((s) => (
              <li key={s} className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold text-primary">{s}</li>
            ))}
          </ul>
        )}
        <SocialLinks instagram={instagram} facebook={facebook} websiteUrl={websiteUrl} size="sm" className="mt-3" />
      </div>
    </div>
  );
}
