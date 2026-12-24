import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ExternalLink, Globe, Copy, Link as LinkIcon, AlertCircle, RotateCcw, Upload,
  User, FileText, MapPin, Share2, Palette, Wand2, Search,
} from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { SubNav, PAGE_PUBLIQUE_TABS } from "@/components/SubNav";
import { PageHeader } from "@/components/PageHeader";
import { Link } from "wouter";
import { ExampleNotice } from "@/components/ExampleNotice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/Field";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { PractitionerPhoto } from "@/components/PractitionerPhoto";
import { SaveBar } from "@/components/SaveBar";
import { useCopyBookingLink } from "@/hooks/use-copy";
import { useToast } from "@/hooks/use-toast";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { isPrimaryDarkened } from "@/lib/brand-theme";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { SpecialtiesInput } from "@/components/SpecialtiesInput";
import { PublicPagePreview } from "@/components/PublicPagePreview";
// Phase 3 Lot 2 — URL publique (path-based en mode actif, sous-domaine en attente DNS)
import { tenantPathUrl } from "@/lib/tenant";
import { QrCodeCard } from "@/components/QrCode";
import {
  BIO_RECOMMENDED, COLOR_PRESETS, DEFAULT_ACCENT, DEFAULT_PRIMARY, completeness, parseSpecialties,
  slugError, slugify, socialHref, typeSlug, type CompletenessField,
} from "@/lib/public-page";

// Suggestions de spécialités naturo courantes (alignées sur l'onboarding).
const SPECIALTY_SUGGESTIONS = [
  "Alimentation", "Gestion du stress", "Sommeil", "Détox", "Immunité",
  "Digestion", "Féminin / hormonal", "Sportif", "Émotionnel", "Énergie",
  "Phytothérapie", "Aromathérapie",
];

/**
 * Redimensionne et compresse une image côté client avant envoi — 1200px de
 * large maximum, JPEG qualité 80. Évite les photos non compressées (plusieurs
 * Mo) qui pénalisaient le poids de la page publique (LCP) et de l'aperçu
 * Open Graph. API Canvas native du navigateur, aucune dépendance ajoutée.
 *
 * Chargement du fichier source via FileReader (data:), pas
 * URL.createObjectURL (blob:) : la CSP img-src du serveur (server/index.ts)
 * autorise "data:" mais pas "blob:" — testé en conditions réelles, la version
 * blob: échouait silencieusement (img.onerror) sans cette contrainte.
 */
function resizeImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxWidth = 1200;
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Canvas non disponible"));
        // Le JPEG n'a pas de transparence : sans fond, un logo détouré devient noir.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = () => reject(new Error("Image invalide"));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error("Fichier illisible"));
    reader.readAsDataURL(file);
  });
}

/** Brouillon éditable construit depuis le profil serveur (ordre des clés stable : sert à la comparaison). */
function fromUser(u: any) {
  return {
    name: u.name || "",
    slug: u.slug || "",
    bio: u.bio || "",
    photoUrl: u.photoUrl || "",
    phone: u.phone || "",
    address: u.address || "",
    city: u.city || "",
    publicPageEnabled: !!u.publicPageEnabled,
    specialties: parseSpecialties(u.specialties),
    primaryColor: u.primaryColor || DEFAULT_PRIMARY,
    accentColor: u.accentColor || DEFAULT_ACCENT,
    instagram: u.instagram || "",
    facebook: u.facebook || "",
    websiteUrl: u.websiteUrl || "",
  };
}
type Draft = ReturnType<typeof fromUser>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Champs modifiés seulement : un onglet resté ouvert n'écrase pas ce qui a changé ailleurs. L'état
 * de publication n'en fait jamais partie, l'interrupteur l'envoie seul.
 */
function changes(draft: Draft, saved: Draft): Partial<Draft> {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
    key !== "publicPageEnabled" && !same(value, saved[key as keyof Draft])));
}

/** Champ ciblé par un clic sur un élément manquant de la complétude. */
const FIELD_IDS: Record<CompletenessField, string> = {
  name: "pp-name", photoUrl: "pp-photo", bio: "pp-bio", city: "pp-city", specialties: "pp-specialties",
};

function focusField(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
  const target = el.matches("input, textarea, button, label") ? el : el.querySelector<HTMLElement>("input, textarea, button");
  setTimeout(() => (target as HTMLElement | null)?.focus({ preventScroll: true }), 300);
}

function Section({ icon: Icon, title, hint, children }: { icon: typeof User; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-start gap-2 border-b border-border pb-2">
        <Icon className="h-4 w-4 text-primary mt-1 shrink-0" />
        <div>
          <h2 className="text-base">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function SocialField({ id, label, kind, value, placeholder, onChange, testId }: {
  id: string; label: string; kind: "instagram" | "facebook" | "website"; value: string;
  placeholder: string; onChange: (v: string) => void; testId: string;
}) {
  const href = socialHref(kind, value);
  const invalid = !!value.trim() && !href;
  return (
    <Field
      label={label}
      error={invalid && "Format non reconnu : ce lien ne sera pas affiché."}
      help={href && (
        <a href={href} target="_blank" rel="noreferrer" className="block truncate hover:text-primary">{href.replace(/^https?:\/\/(www\.)?/, "")}</a>
      )}
    >
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} />
    </Field>
  );
}

export default function PublicPageEditor() {
  const { toast } = useToast();
  const { user, refetch } = useAuth();
  const { data, error: loadError, refetch: reload } = useQuery<{ user: any }>({ queryKey: ["/api/profile"] });
  // A11 — état d'indexation calculé côté serveur (mêmes règles que le sitemap).
  const { data: seo } = useQuery<{ indexable: boolean; missing: string[] }>({
    queryKey: ["/api/profile/seo"],
  });

  // Brouillon vs état enregistré : un rechargement du profil (après une
  // publication par l'interrupteur, par exemple) n'écrase jamais une saisie en cours.
  const saved = useMemo(() => (data?.user ? fromUser(data.user) : null), [data]);
  const prevSaved = useRef<Draft | null>(null);
  const [draft, setDraft] = useState<Draft>(() => fromUser({}));
  useEffect(() => {
    if (!saved) return;
    // Valeur capturée ici : la fonction passée à setDraft s'exécute plus tard, après l'affectation de la ref.
    const before = prevSaved.current;
    setDraft((prev) => {
      const untouched = !before || same(prev, before);
      return untouched ? saved : { ...prev, publicPageEnabled: saved.publicPageEnabled };
    });
    prevSaved.current = saved;
  }, [saved]);
  // Champ refusé par le serveur : l'erreur s'affiche dessous, jusqu'à la prochaine frappe.
  const [refused, setRefused] = useState<{ field: string; message: string } | null>(null);
  const errorOf = (field: keyof Draft) => refused?.field === field && refused.message;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setRefused((e) => (e?.field === key ? null : e));
  };

  // La publication s'enregistre seule (interrupteur) : elle ne compte pas comme modification en attente.
  const dirty = !!saved && !!prevSaved.current && !same({ ...draft, publicPageEnabled: saved.publicPageEnabled }, saved);
  const slugChanged = !!saved && draft.slug !== saved.slug;
  // Une ancienne adresse hors format n'empêche pas d'enregistrer le reste.
  const slugErr = slugChanged ? slugError(draft.slug) : null;
  const { pct, missing } = completeness(draft);
  const bioLength = draft.bio.trim().length;

  const liveSlug = saved?.slug || user?.slug || "";
  const publicUrl = liveSlug ? tenantPathUrl(liveSlug) : "";
  const copyPublicUrl = useCopyBookingLink(liveSlug);

  function afterSave() {
    queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
    queryClient.invalidateQueries({ queryKey: ["/api/profile/seo"] });
    queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
    refetch();
  }
  function saveError(e: any) {
    const field = e?.body?.field as string | undefined;
    if (field && document.getElementById(`pp-${field}`)) {
      setRefused({ field, message: e.message });
      focusField(`pp-${field}`);
    }
    toast({ title: "Enregistrement refusé", description: e?.message, variant: "destructive" });
  }

  const saveMut = useMutation({
    mutationFn: async () => apiRequest("PATCH", "/api/profile", changes(draft, saved!)),
    onSuccess: () => {
      afterSave();
      toast({ title: "Page publique enregistrée", variant: "success" });
    },
    onError: saveError,
  });

  // L'interrupteur de publication agit tout de suite : c'est l'action principale
  // de la page, elle ne doit pas dépendre d'un « Enregistrer » oublié. La ville
  // saisie part avec, puisque le serveur l'exige pour publier.
  const publishMut = useMutation({
    mutationFn: async (enabled: boolean) =>
      apiRequest("PATCH", "/api/profile", {
        publicPageEnabled: enabled,
        ...(enabled && saved && draft.city !== saved.city ? { city: draft.city } : {}),
      }),
    onSuccess: (_r, enabled) => {
      afterSave();
      toast({
        title: enabled ? "Votre page est en ligne" : "Votre page est hors ligne",
        description: enabled
          ? "Vos clientes peuvent réserver dès maintenant."
          : `Votre lien affiche désormais « Page introuvable ».${cityMissing ? " Pour la remettre en ligne, il faudra indiquer votre ville." : ""}`,
        variant: enabled ? "success" : undefined,
      });
    },
    onError: (e, enabled) => {
      set("publicPageEnabled", !enabled);
      saveError(e);
    },
  });

  const save = () => { if (dirty && !slugErr && !saveMut.isPending) saveMut.mutate(); };

  // Ctrl/Cmd + S pour enregistrer.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useUnsavedGuard(dirty);

  const online = !!saved?.publicPageEnabled;
  const cityMissing = !draft.city.trim();

  if (!saved) {
    return (
      <AppLayout>
        <SubNav group="page-publique" tabs={PAGE_PUBLIQUE_TABS} />
        <PageHeader title="Page publique" icon={Globe} />
        {loadError ? <LoadError what="votre page" error={loadError} onRetry={reload} /> : <Loading />}
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="pb-24">
        <SubNav group="page-publique" tabs={PAGE_PUBLIQUE_TABS} />
        <PageHeader
          title="Page publique"
          subtitle="Votre vitrine en ligne : présentation, prestations et réservation."
          icon={Globe}
          actions={publicUrl && (
            <Button asChild variant="outline" data-testid="link-preview-public">
              <a href={publicUrl} target="_blank" rel="noreferrer">Voir ma page <ExternalLink aria-hidden="true" /></a>
            </Button>
          )}
        />
        <ExampleNotice />

        {/* Lot 5 (QC Page publique) — sans configuration email, les clientes qui
            réservent ne reçoivent AUCUNE confirmation, sans que rien ne le signale. */}
        {data?.user && !data.user.hasResendApiKey && (
          <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 px-4 py-3 text-sm flex items-start gap-2" data-testid="banner-email-not-configured">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Votre envoi d'e-mails n'est pas configuré.</strong> Les rappels de la veille à vos clientes sont{" "}
              <strong>inactifs</strong>, et les confirmations de réservation partent, au mieux, avec l'expéditeur
              générique Naturo Pro. Ajoutez votre clé Resend et votre adresse d'expéditeur dans{" "}
              <Link href="/app/settings?section=rappels" className="font-semibold underline">Paramètres, E-mails et rappels</Link>.
            </span>
          </div>
        )}

        {/* Publication + lien : l'essentiel, en tête de page. */}
        <div className="card-naturo mb-5 space-y-4" data-testid="card-public-url">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span
                className={`h-2.5 w-2.5 rounded-full shrink-0 ${online ? "bg-emerald-500" : "bg-muted-foreground/40"}`}
                aria-hidden
              />
              <div>
                <p className="font-bold" data-testid="text-publication-status">
                  {online ? "Votre page est en ligne" : "Votre page est hors ligne"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {online
                    ? "Vos clientes peuvent la consulter et réserver."
                    : cityMissing
                      ? <span id="pp-publish-help">Pour la publier, indiquez d'abord la ville de votre cabinet.</span>
                      : "Personne ne peut la consulter tant qu'elle n'est pas publiée."}
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm font-bold cursor-pointer tactile:min-h-11">
              {online ? "Publiée" : "Publier"}
              <Switch
                checked={draft.publicPageEnabled}
                disabled={publishMut.isPending}
                onCheckedChange={(v) => {
                  if (v && cityMissing) return focusField("pp-city");
                  set("publicPageEnabled", v);
                  publishMut.mutate(v);
                }}
                aria-label="Publier la page"
                aria-describedby={cityMissing && !online ? "pp-publish-help" : undefined}
                data-testid="switch-public-enabled"
              />
            </label>
          </div>
          {cityMissing && !online && (
            <Button type="button" variant="outline" size="sm" onClick={() => focusField("pp-city")} data-testid="button-goto-city">
              <MapPin aria-hidden="true" /> Renseigner la ville
            </Button>
          )}

          <div>
            <Label htmlFor="pp-public-url" className="flex items-center gap-1.5"><LinkIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> Votre lien à partager</Label>
            <div className="flex items-stretch gap-2 mt-1">
              <Input
                id="pp-public-url"
                readOnly
                value={publicUrl}
                className="font-mono text-sm"
                onClick={(e) => (e.target as HTMLInputElement).select()}
                data-testid="input-public-url"
              />
              <Button type="button" variant="outline" onClick={copyPublicUrl} className="shrink-0" aria-label="Copier mon lien" data-testid="button-copy-public-url">
                <Copy aria-hidden="true" /> <span className="hidden sm:inline">Copier</span>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              À mettre dans votre signature d'e-mail, vos SMS, votre bio Instagram ou votre fiche Google.
            </p>
          </div>
        </div>

        {/* Complétude + référencement, regroupés : ce qui manque, en un clic. */}
        <div className="card-naturo mb-5 space-y-3" data-testid="card-completeness">
          <div className="flex items-center justify-between">
            <h2 className="text-base">Complétude de votre page</h2>
            <span className={`text-sm font-bold ${pct >= 80 ? "text-primary" : "text-amber-700"}`}>{pct}&nbsp;%</span>
          </div>
          <div className="h-2.5 rounded-full bg-secondary overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${pct >= 80 ? "bg-primary" : "bg-amber-500"}`}
              style={{ width: `${pct}%` }}
              data-testid="bar-completeness"
            />
          </div>
          {missing.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground mr-1">À compléter :</span>
              {missing.map((m) => (
                <button
                  key={m.field}
                  type="button"
                  onClick={() => focusField(FIELD_IDS[m.field])}
                  className="rounded-sm border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-800 hover:bg-amber-100 tactile:min-h-11 tactile:px-3"
                  data-testid={`button-complete-${m.field}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-primary font-medium">Votre page est complète.</p>
          )}

          {/* Référencement (audit SEO du 15/08/2026, A11) — une fiche trop
              incomplète reste accessible par son lien mais sort du sitemap et
              de l'annuaire : autant dire lesquels champs la bloquent. */}
          {seo && (
            <div className="flex items-start gap-2 text-xs pt-3 border-t border-border" data-testid="text-seo-status">
              <Search className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${seo.indexable ? "text-primary" : "text-amber-700"}`} />
              {seo.indexable ? (
                <p>
                  <span className="font-bold text-primary">Référencée.</span>{" "}
                  <span className="text-muted-foreground">Votre fiche figure dans l'annuaire et dans le plan du site transmis à Google.</span>
                </p>
              ) : (
                <p>
                  <span className="font-bold text-amber-700">Pas encore proposée à Google.</span>{" "}
                  <span className="text-muted-foreground">
                    Il manque {seo.missing.join(", ")}. Votre page reste accessible par son lien direct.
                  </span>
                </p>
              )}
            </div>
          )}
        </div>

        {/* Deux colonnes : formulaire + aperçu live */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr,360px] gap-5 items-start">
          <div className="card-naturo space-y-8">
            <Section icon={User} title="Identité">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Nom affiché" error={errorOf("name")}>
                  <Input id="pp-name" value={draft.name} onChange={(e) => set("name", e.target.value)} data-testid="input-name" />
                </Field>
                <div>
                  <Field
                    label="Adresse de la page"
                    error={slugErr ? <span data-testid="text-slug-error">{slugErr}</span> : errorOf("slug")}
                    help={slugChanged ? (
                      <span className="text-amber-700" data-testid="text-slug-change-warning">
                        {online ? "Les liens et QR codes déjà partagés ne fonctionneront plus." : "Les liens et QR codes déjà partagés ne fonctionneront plus, même une fois la page remise en ligne."}
                      </span>
                    ) : <span className="block truncate">{tenantPathUrl(draft.slug).replace("https://", "")}</span>}
                  >
                    <Input
                      id="pp-slug" value={draft.slug} autoCapitalize="none" spellCheck={false}
                      onChange={(e) => set("slug", typeSlug(e.target.value))}
                      onBlur={() => { if (draft.slug.endsWith("-")) set("slug", slugify(draft.slug)); }}
                      data-testid="input-slug"
                    />
                  </Field>
                  {draft.name.trim() && slugify(draft.name) !== draft.slug && (
                    <Button type="button" variant="ghost" size="sm" className="-ml-3 mt-1" onClick={() => set("slug", slugify(draft.name))} data-testid="button-slug-from-name">
                      <Wand2 aria-hidden="true" /> Reprendre mon nom
                    </Button>
                  )}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-sm font-semibold">Photo de profil</p>
                <div className="flex items-center gap-3">
                  <PractitionerPhoto name={draft.name || "?"} photoUrl={draft.photoUrl} className="h-16 w-16 text-2xl" />
                  <div className="flex flex-col gap-2">
                    <label id="pp-photo" tabIndex={0}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); (e.currentTarget.querySelector("input") as HTMLInputElement)?.click(); } }}
                      className="inline-flex min-h-9 w-fit cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm font-semibold hover:bg-secondary tactile:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      data-testid="label-upload-photo">
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      {draft.photoUrl ? "Changer la photo" : "Importer une photo"}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        data-testid="input-photo-file"
                        onChange={async (e) => {
                          const input = e.target;
                          const file = input.files?.[0];
                          if (!file) return;
                          // Photo d'iPhone : le navigateur ne sait pas la lire.
                          if (/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
                            toast({
                              title: "Format HEIC non pris en charge",
                              description: "Enregistrez la photo en JPEG ou PNG, ou choisissez-la directement depuis votre téléphone.", variant: "destructive",
                            });
                            input.value = "";
                            return;
                          }
                          // Garde-fou large : le fichier d'origine n'a plus besoin d'être déjà
                          // compressé (resizeImageFile s'en charge) — seuil élevé pour éviter
                          // uniquement un cas dégénéré qui ferait ramer le navigateur.
                          if (file.size > 15 * 1024 * 1024) {
                            toast({ title: "Image trop lourde", description: "Maximum 15 Mo pour le fichier d'origine.", variant: "destructive" });
                            input.value = "";
                            return;
                          }
                          try {
                            set("photoUrl", await resizeImageFile(file));
                          } catch {
                            toast({ title: "Photo illisible", description: "Choisissez une image JPEG, PNG ou WebP.", variant: "destructive" });
                          }
                          input.value = "";
                        }}
                      />
                    </label>
                    {draft.photoUrl && (
                      <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => set("photoUrl", "")} data-testid="button-remove-photo">
                        Retirer la photo
                      </Button>
                    )}
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Un portrait souriant, de face, sur fond clair : c'est la première chose que vos clientes regardent.
                </p>
                {/^https?:/.test(draft.photoUrl) && !draft.photoUrl.startsWith("https://images.unsplash.com/") && (
                  <p className="mt-1 text-xs text-amber-700" data-testid="text-external-photo">
                    Cette photo vient d'un autre site et ne s'affiche pas sur votre page. Importez-la depuis votre appareil.
                  </p>
                )}
              </div>
            </Section>

            <Section icon={FileText} title="Présentation" hint="Votre parcours, votre approche, ce que vos clientes viennent chercher.">
              <div>
                <Field label="Texte de présentation" error={errorOf("bio")}>
                  <Textarea id="pp-bio" rows={7} value={draft.bio} onChange={(e) => set("bio", e.target.value)}
                    placeholder="Ex. : Naturopathe à Lyon depuis 2019, je vous accompagne sur la digestion, le sommeil et la gestion du stress…"
                    data-testid="input-bio" />
                </Field>
                {/* Aide à la rédaction (Action 18, 07/08/2026) — seuil aligné sur le critère
                    SEO réel (Onglet 2, Cocon 8) : une bio trop courte prive la fiche de son
                    potentiel de référencement local, indépendamment de son intérêt pour un
                    lecteur humain. */}
                <div className="flex items-center gap-2 mt-1.5">
                  <div className="h-1 flex-1 rounded-full bg-secondary overflow-hidden">
                    <div className={`h-full ${bioLength >= BIO_RECOMMENDED ? "bg-primary" : "bg-amber-500"}`}
                      style={{ width: `${Math.min(100, (bioLength / BIO_RECOMMENDED) * 100)}%` }} />
                  </div>
                  <p className={`text-xs shrink-0 ${bioLength >= BIO_RECOMMENDED ? "text-muted-foreground" : "text-amber-700"}`} data-testid="text-bio-counter">
                    {bioLength} / {BIO_RECOMMENDED} caractères recommandés
                  </p>
                </div>
              </div>
              <div id="pp-specialties">
                <Label htmlFor="pp-specialties-input" className="mb-1.5 block">Spécialités</Label>
                <SpecialtiesInput
                  id="pp-specialties-input"
                  value={draft.specialties}
                  onChange={(next) => set("specialties", next)}
                  suggestions={SPECIALTY_SUGGESTIONS}
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Tapez une spécialité puis Entrée, ou choisissez une suggestion.
                </p>
              </div>
            </Section>

            <Section icon={MapPin} title="Coordonnées" hint="La ville est indispensable pour apparaître dans les recherches locales.">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label="Ville" error={errorOf("city")}
                  help={cityMissing && (
                    <span className="text-amber-700" data-testid="text-city-warning">
                      {online ? "Recommandée." : "Obligatoire pour publier."} Sans ville, votre fiche n'apparaît pas sur « naturopathe [votre ville] ».
                    </span>
                  )}
                >
                  <Input id="pp-city" value={draft.city} onChange={(e) => set("city", e.target.value)} autoComplete="address-level2" data-testid="input-city" />
                </Field>
                <Field label="Téléphone" optional error={errorOf("phone")} help="Non affiché sur votre page. Il figure dans les e-mails de rendez-vous.">
                  <Input id="pp-phone" type="tel" value={draft.phone} onChange={(e) => set("phone", e.target.value)} autoComplete="tel" data-testid="input-phone" />
                </Field>
              </div>
              <Field label="Adresse du cabinet" optional error={errorOf("address")}>
                <Input id="pp-address" value={draft.address} onChange={(e) => set("address", e.target.value)} placeholder="12 rue des Lilas" autoComplete="street-address" data-testid="input-address" />
              </Field>
            </Section>

            <Section icon={Share2} title="Réseaux et site" hint="Affichés sous votre présentation, sur votre page publique.">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <SocialField id="pp-instagram" label="Instagram" kind="instagram" value={draft.instagram} placeholder="@pseudo ou URL"
                  onChange={(v) => set("instagram", v)} testId="input-instagram" />
                <SocialField id="pp-facebook" label="Facebook" kind="facebook" value={draft.facebook} placeholder="URL de la page"
                  onChange={(v) => set("facebook", v)} testId="input-facebook" />
                <SocialField id="pp-website" label="Site web" kind="website" value={draft.websiteUrl} placeholder="monsite.fr"
                  onChange={(v) => set("websiteUrl", v)} testId="input-website" />
              </div>
            </Section>

            <Section icon={Palette} title="Apparence">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Palettes proposées">
                {COLOR_PRESETS.map((p) => {
                  const active = draft.primaryColor.toLowerCase() === p.primary.toLowerCase() && draft.accentColor.toLowerCase() === p.accent.toLowerCase();
                  return (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, primaryColor: p.primary, accentColor: p.accent }))}
                      aria-pressed={active}
                      className={`flex items-center gap-2 rounded-md border py-1.5 pl-1.5 pr-3 text-xs font-bold tactile:min-h-11 ${active ? "border-primary bg-secondary" : "border-input hover:bg-secondary"}`}
                      data-testid={`button-preset-${p.name.toLowerCase()}`}
                    >
                      <span className="flex">
                        <span className="h-5 w-5 rounded-sm" style={{ background: p.primary }} />
                        <span className="h-5 w-5 rounded-sm -ml-1.5" style={{ background: p.accent }} />
                      </span>
                      {p.name}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="color"
                    value={draft.primaryColor}
                    onChange={(e) => set("primaryColor", e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-sm border border-input bg-transparent tactile:h-11"
                    data-testid="input-primary-color"
                  />
                  <span>Couleur principale</span>
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="color"
                    value={draft.accentColor}
                    onChange={(e) => set("accentColor", e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-sm border border-input bg-transparent tactile:h-11"
                    data-testid="input-accent-color"
                  />
                  <span>Couleur d'accent</span>
                </label>
                {(draft.primaryColor !== DEFAULT_PRIMARY || draft.accentColor !== DEFAULT_ACCENT) && (
                  <Button
                    type="button" variant="ghost" size="sm" data-testid="button-reset-colors"
                    onClick={() => setDraft((d) => ({ ...d, primaryColor: DEFAULT_PRIMARY, accentColor: DEFAULT_ACCENT }))}
                  >
                    <RotateCcw aria-hidden="true" /> Couleurs d'origine
                  </Button>
                )}
              </div>
              {isPrimaryDarkened(draft.primaryColor) && (
                <p className="text-xs text-muted-foreground" data-testid="text-color-contrast-warning">
                  Couleur claire : nous la fonçons un peu pour que le texte reste lisible.
                </p>
              )}
            </Section>
          </div>

          {/* Aperçu live + QR code */}
          <div className="lg:sticky lg:top-4 space-y-5">
            <div>
              <h2 className="mb-2 text-base">Aperçu</h2>
              <PublicPagePreview
                name={draft.name}
                bio={draft.bio}
                photoUrl={draft.photoUrl}
                city={draft.city}
                address={draft.address}
                specialties={draft.specialties}
                primaryColor={draft.primaryColor}
                accentColor={draft.accentColor}
                instagram={draft.instagram}
                facebook={draft.facebook}
                websiteUrl={draft.websiteUrl}
                offline={!draft.publicPageEnabled}
              />
            </div>
            {/* Lot 2c — QR code imprimable de la page de réservation. */}
            {publicUrl && <QrCodeCard url={publicUrl} fileName={`qr-reservation-${liveSlug || "page"}`} compact />}
          </div>
        </div>
      </div>

      <SaveBar dirty={dirty} saving={saveMut.isPending} canSave={!slugErr} onSave={save} onDiscard={() => { setDraft(saved); setRefused(null); }} />
    </AppLayout>
  );
}
