import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Field } from "@/components/Field";
import { NumberField, PriceField } from "@/components/NumberField";
import { LoadError } from "@/components/LoadError";
import { Loading } from "@/components/Loading";
import { useToast } from "@/hooks/use-toast";
import { useCopyBookingLink } from "@/hooks/use-copy";
import { apiRequest, queryClient, SESSION_KEY } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { parseSpecialties } from "@/lib/public-page";
import { tenantPathUrl } from "@/lib/tenant";
import { isExampleHours } from "@shared/account";

const SPECIALTY_OPTIONS = ["Alimentation", "Stress", "Sommeil", "Digestion", "Hormones", "Énergie", "Détox", "Sport"];
const BIO_MAX = 2000;
const BIO_RECOMMENDED = 300;
const TOTAL_STEPS = 3;

type Category = { id: number; name: string; durationMinutes: number; priceCents: number };
type Profile = { phone: string; city: string; address: string; bio: string; specialties: string[] };
type ServiceEdit = { name?: string; durationMinutes?: number | null; priceCents?: number | null };

/** Prestation telle qu'à l'écran, et le premier point à corriger. */
const edited = (c: Category, e: ServiceEdit = {}) => ({
  name: e.name ?? c.name,
  durationMinutes: e.durationMinutes === undefined ? c.durationMinutes : e.durationMinutes,
  priceCents: e.priceCents === undefined ? c.priceCents : e.priceCents,
});
const serviceErrors = (s: ReturnType<typeof edited>) => ({
  name: s.name.trim() ? undefined : "À remplir",
  durationMinutes: s.durationMinutes && s.durationMinutes > 0 ? undefined : "Durée à remplir",
  priceCents: s.priceCents === null ? "Prix à remplir (0 si gratuit)" : undefined,
});
const hasError = (s: ReturnType<typeof edited>) => Object.values(serviceErrors(s)).some(Boolean);

export default function Onboarding() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();
  const copyLink = useCopyBookingLink(user?.slug);
  const [step, setStep] = useState(1);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [initial] = useState<Profile>(() => ({
    phone: user?.phone || "", city: user?.city || "", address: user?.address || "", bio: user?.bio || "",
    specialties: parseSpecialties(user?.specialties),
  }));
  const [data, setData] = useState<Profile>(initial);
  const [customSpecialty, setCustomSpecialty] = useState("");
  const [services, setServices] = useState<Record<number, ServiceEdit>>({});

  const categories = useQuery<Category[]>({ queryKey: ["/api/categories"] });
  const { data: hours } = useQuery<any[]>({ queryKey: ["/api/availability"] });

  useEffect(() => { document.title = "Mise en route · Naturo Pro"; }, []);
  // À chaque écran, le clavier repart du titre : resté sur « Suivant », un second appui sautait une étape.
  const title = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (opened.current) title.current?.focus({ preventScroll: true });
    opened.current = true;
  }, [step, done]);

  const update = <K extends keyof Profile>(key: K, value: Profile[K]) => setData((d) => ({ ...d, [key]: value }));
  const toggleSpecialty = (s: string) =>
    update("specialties", data.specialties.includes(s) ? data.specialties.filter((x) => x !== s) : [...data.specialties, s]);
  const editService = (id: number, patch: ServiceEdit) =>
    setServices((all) => ({ ...all, [id]: { ...all[id], ...patch } }));

  const addCustomSpecialty = () => {
    const v = customSpecialty.trim();
    if (v && !data.specialties.includes(v)) update("specialties", [...data.specialties, v]);
    setCustomSpecialty("");
  };

  /** Enregistre ce qui est saisi. `false` si le serveur a refusé : la saisie reste à l'écran. */
  async function save(): Promise<boolean> {
    setSubmitting(true);
    try {
      for (const c of categories.data ?? []) {
        const s = edited(c, services[c.id]);
        const changed = s.name.trim() !== c.name || s.durationMinutes !== c.durationMinutes || s.priceCents !== c.priceCents;
        if (!changed || hasError(s)) continue;
        await apiRequest("PATCH", `/api/categories/${c.id}`, { ...s, name: s.name.trim() });
      }
      // Une spécialité tapée sans « Ajouter » compte aussi. Seuls les champs modifiés partent :
      // le schéma du serveur refuse toute clé inconnue.
      const pending = customSpecialty.trim();
      const specialties = pending && !data.specialties.includes(pending) ? [...data.specialties, pending] : data.specialties;
      const values: Profile = { ...data, specialties };
      const payload = Object.fromEntries((Object.keys(values) as (keyof Profile)[])
        .filter((k) => JSON.stringify(values[k]) !== JSON.stringify(initial[k]))
        .map((k) => [k, typeof values[k] === "string" ? (values[k] as string).trim() : values[k]]));
      await apiRequest("POST", "/api/auth/onboarding", payload);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SESSION_KEY }),
        queryClient.invalidateQueries({ queryKey: ["/api/profile"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/categories"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/onboarding/checklist"] }),
      ]);
      return true;
    } catch (e: any) {
      toast({ title: "Enregistrement impossible", description: e?.message, variant: "destructive" });
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function leave() {
    if (!(await save())) return;
    toast({ title: "À plus tard", description: "Vous pourrez compléter votre profil dans Ma page publique." });
    navigate("/app");
  }
  async function editHours() {
    if (await save()) navigate("/app/availability");
  }
  async function finish() {
    if (await save()) setDone(true);
  }

  if (done && user) {
    const url = tenantPathUrl(user.slug);
    return (
      <main className="leaf-bg flex min-h-screen items-center justify-center px-4 py-10">
        <div className="card-naturo w-full max-w-xl space-y-5" data-testid="onboarding-done">
          <div>
            <h1 ref={title} tabIndex={-1} className="text-2xl focus:outline-none">{user.publicPageEnabled ? "Votre page est en ligne" : "C'est prêt"}</h1>
            <p className="mt-1 text-muted-foreground">
              {user.publicPageEnabled
                ? "Vos clientes peuvent réserver dès maintenant avec ce lien."
                : "Mettez votre page en ligne depuis Ma page publique quand vous le voulez."}
            </p>
          </div>
          {user.publicPageEnabled && (
            <>
              <p className="rounded-md bg-secondary px-3 py-2 text-sm font-semibold text-heading [overflow-wrap:anywhere]" data-testid="text-public-url">{url}</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="outline" onClick={copyLink} data-testid="button-copy-public-url"><Copy /> Copier le lien</Button>
                <Button variant="outline" asChild>
                  <a href={url} target="_blank" rel="noopener" data-testid="link-open-public-page"><ExternalLink /> Ouvrir ma page</a>
                </Button>
              </div>
            </>
          )}
          <Button size="lg" className="w-full" onClick={() => navigate("/app")} data-testid="button-goto-dashboard">Aller au tableau de bord</Button>
        </div>
      </main>
    );
  }

  const canFinish = (categories.data ?? []).every((c) => !hasError(edited(c, services[c.id])));

  return (
    <main className="leaf-bg min-h-screen px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="text-2xl sm:text-3xl">Préparez votre page de réservation</h1>
        <p className="mb-6 mt-1 text-muted-foreground">
          Elle est déjà en ligne avec des exemples : remplacez-les avant de partager votre lien.
        </p>

        <div className="mb-6">
          <p className="mb-2 text-sm font-semibold" id="onboarding-step">Étape {step} sur {TOTAL_STEPS}</p>
          <Progress value={(step / TOTAL_STEPS) * 100} className="h-2" aria-labelledby="onboarding-step" />
        </div>

        <div className="card-naturo">
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 ref={title} tabIndex={-1} className="mb-1 text-xl focus:outline-none">Votre cabinet</h2>
                <p className="text-sm text-muted-foreground">
                  La ville, l'adresse et la présentation apparaîtront sur votre page. Votre téléphone reste privé.
                </p>
              </div>
              <Field label="Ville" help="C'est elle qui vous fait trouver sur Google.">
                <Input autoComplete="address-level2" maxLength={255} placeholder="Lyon" value={data.city} onChange={(e) => update("city", e.target.value)} data-testid="input-city" />
              </Field>
              <Field label="Adresse" optional>
                <Input autoComplete="street-address" maxLength={500} placeholder="12 rue de la Paix" value={data.address} onChange={(e) => update("address", e.target.value)} data-testid="input-address" />
              </Field>
              <Field label="Téléphone" optional>
                <Input type="tel" autoComplete="tel" maxLength={50} placeholder="06 12 34 56 78" value={data.phone} onChange={(e) => update("phone", e.target.value)} data-testid="input-phone" />
              </Field>
              <Field
                label="Présentation"
                optional
                help={`${data.bio.trim().length} / ${BIO_RECOMMENDED} caractères conseillés pour être visible sur Google`}
              >
                <Textarea placeholder="Quelques mots sur vous, votre approche…" maxLength={BIO_MAX} rows={5} value={data.bio} onChange={(e) => update("bio", e.target.value)} data-testid="input-bio" />
              </Field>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 ref={title} tabIndex={-1} className="mb-1 text-xl focus:outline-none">Vos spécialités</h2>
                <p className="text-sm text-muted-foreground">Choisissez celles qui vous correspondent.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {[...SPECIALTY_OPTIONS, ...data.specialties.filter((s) => !SPECIALTY_OPTIONS.includes(s))].map((s) => {
                  const active = data.specialties.includes(s);
                  return (
                    <Button
                      key={s}
                      type="button"
                      variant={active ? "default" : "outline"}
                      aria-pressed={active}
                      onClick={() => toggleSpecialty(s)}
                      data-testid={`chip-specialty-${s.toLowerCase()}`}
                    >
                      {active && <Check aria-hidden="true" />}{s}
                    </Button>
                  );
                })}
              </div>
              <div className="flex items-end gap-2">
                <Field label="Une autre spécialité" optional className="flex-1">
                  <Input
                    maxLength={100}
                    value={customSpecialty}
                    onChange={(e) => setCustomSpecialty(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustomSpecialty(); } }}
                    data-testid="input-custom-specialty"
                  />
                </Field>
                <Button type="button" variant="outline" onClick={addCustomSpecialty} data-testid="button-add-specialty">Ajouter</Button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6">
              <div>
                <h2 ref={title} tabIndex={-1} className="mb-1 text-xl focus:outline-none">Vos prestations</h2>
                <p className="text-sm text-muted-foreground">
                  Ces exemples sont visibles sur votre page. Mettez vos noms, vos durées et vos tarifs.
                </p>
              </div>
              {categories.error ? (
                <LoadError card={false} what="vos prestations" error={categories.error} onRetry={categories.refetch} />
              ) : !categories.data ? <Loading variant="list" /> : (
                <ul className="divide-y divide-border">
                  {categories.data.map((c) => {
                    const s = edited(c, services[c.id]);
                    const errors = serviceErrors(s);
                    return (
                      <li key={c.id} className="grid grid-cols-2 gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[1fr_8rem_8rem]" data-testid={`row-service-${c.id}`}>
                        <Field label="Prestation" error={errors.name} className="col-span-2 sm:col-span-1">
                          <Input maxLength={255} value={s.name} onChange={(e) => editService(c.id, { name: e.target.value })} data-testid={`input-service-name-${c.id}`} />
                        </Field>
                        <Field label="Durée (min)" error={errors.durationMinutes}>
                          <NumberField value={s.durationMinutes} onValueChange={(v) => editService(c.id, { durationMinutes: v })} data-testid={`input-service-duration-${c.id}`} />
                        </Field>
                        <Field label="Prix (€)" error={errors.priceCents}>
                          <PriceField cents={s.priceCents} onCentsChange={(v) => editService(c.id, { priceCents: v })} data-testid={`input-service-price-${c.id}`} />
                        </Field>
                      </li>
                    );
                  })}
                </ul>
              )}
              {hours && isExampleHours(hours) && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm">
                  <p data-testid="text-example-hours">
                    <strong className="font-semibold">Vos horaires :</strong> lundi à vendredi, 9&nbsp;h&nbsp;à&nbsp;12&nbsp;h et 14&nbsp;h&nbsp;à&nbsp;18&nbsp;h.
                  </p>
                  <Button type="button" variant="outline" onClick={editHours} disabled={submitting || !canFinish} data-testid="button-edit-hours">
                    Modifier
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="mt-8 flex flex-col-reverse gap-3 min-[360px]:flex-row min-[360px]:justify-between">
            {step > 1 && (
              <Button type="button" variant="outline" size="lg" onClick={() => setStep(step - 1)} disabled={submitting} data-testid="button-prev">
                <ChevronLeft /> Précédent
              </Button>
            )}
            {step < TOTAL_STEPS ? (
              <Button type="button" size="lg" className="min-[360px]:ml-auto" onClick={() => setStep(step + 1)} disabled={submitting} data-testid="button-next">
                Suivant <ChevronRight />
              </Button>
            ) : (
              <Button type="button" size="lg" className="min-[360px]:ml-auto" onClick={finish} disabled={submitting || !canFinish} data-testid="button-finish">
                {submitting ? "Enregistrement…" : "Terminer"}
              </Button>
            )}
          </div>
        </div>

        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={leave}
            disabled={submitting}
            className="text-sm font-semibold text-muted-foreground underline underline-offset-4 hover:text-foreground tactile:min-h-11"
            data-testid="button-skip-onboarding"
          >
            Terminer plus tard
          </button>
        </div>
      </div>
    </main>
  );
}
