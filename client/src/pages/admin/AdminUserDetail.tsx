import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { LogIn, Shield } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { Field } from "@/components/Field";
import { Loading } from "@/components/Loading";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useConfirm } from "@/hooks/use-confirm";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { dateKey, parseSlot, timeKey } from "@/lib/agenda-time";
import { formatDate } from "@/lib/format";
import { PLAN_STATUS } from "@/lib/status";
import { AdminLoadError, PlanBadge, activity, canExtendTrial, trialNote, useAccountActions, type AdminUser } from "./accounts";

/** Valeur du champ « Fin de l'essai », à l'heure du cabinet. */
const toCabinetInput = (ts?: number | null): string => (ts ? `${dateKey(ts)}T${timeKey(ts)}` : "");

const draftFrom = (u: AdminUser) => ({
  plan: u.plan || "trial",
  trialEndsAt: toCabinetInput(u.trialEndsAt),
  isDemo: !!u.isDemo,
  emailVerified: !!u.emailVerifiedAt,
});

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words font-semibold">{children}</dd>
    </div>
  );
}

function CheckField({ id, label, help, checked, onChange, testid }: {
  id: string; label: string; help?: string; checked: boolean; onChange: (v: boolean) => void; testid: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} aria-describedby={help && `${id}-help`} data-testid={testid} />
      <div>
        <Label htmlFor={id} className="cursor-pointer leading-5">{label}</Label>
        {help && <p id={`${id}-help`} className="mt-1 text-sm text-muted-foreground">{help}</p>}
      </div>
    </div>
  );
}

export default function AdminUserDetail() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, isLoading, error, refetch } = useQuery<{ user: AdminUser }>({
    queryKey: ["/api/admin/users", id],
    queryFn: async () => (await apiRequest("GET", `/api/admin/users/${id}`)).json(),
  });
  const u = data?.user;

  return (
    <AppLayout>
      <PageHeader
        title={u?.name || "Compte"}
        icon={Shield}
        backTo={{ href: "/admin/users", label: "Comptes" }}
        subtitle={u && <><PlanBadge user={u} />{trialNote(u) && <span className="ml-2">{trialNote(u)}</span>}</>}
      />
      {error ? <AdminLoadError what="ce compte" error={error} onRetry={refetch} />
        : isLoading || !u ? <Loading label="Chargement du compte…" />
        : <Account key={u.id} u={u} />}
    </AppLayout>
  );
}

function Account({ u }: { u: AdminUser }) {
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const actions = useAccountActions();
  const saved = draftFrom(u);
  const savedKey = JSON.stringify(saved);
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(JSON.parse(savedKey)), [savedKey]);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = JSON.stringify(draft) !== savedKey;
  useUnsavedGuard(dirty);

  async function save() {
    if (draft.plan === "trial" && !draft.trialEndsAt && !(await confirm({
      title: "Essai sans date de fin ?",
      description: `${u.name} gardera toutes les fonctions sans limite de temps et sans payer.`,
      confirmLabel: "Enregistrer sans date",
    }))) return;
    actions.save(u, {
      plan: draft.plan,
      isDemo: draft.isDemo,
      trialEndsAt: parseSlot(draft.trialEndsAt.slice(0, 10), draft.trialEndsAt.slice(11)),
      emailVerifiedAt: draft.emailVerified ? u.emailVerifiedAt || Date.now() : null,
    });
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <form className="card-naturo space-y-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <h2 className="text-lg">Formule et accès</h2>
        <div className="space-y-1.5">
          <Label htmlFor="account-plan">Formule</Label>
          <Select value={draft.plan} onValueChange={(plan) => set({ plan })}>
            <SelectTrigger id="account-plan" data-testid="select-plan"><SelectValue /></SelectTrigger>
            <SelectContent>
              {["free", "trial", "active", "suspended"].map((p) => <SelectItem key={p} value={p}>{PLAN_STATUS[p].label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Field label="Fin de l'essai" help="Sans date de fin, un compte en essai garde un accès illimité.">
          <Input
            type="datetime-local"
            value={draft.trialEndsAt}
            onChange={(e) => set({ trialEndsAt: e.target.value })}
            data-testid="input-trial-ends"
          />
        </Field>
        <CheckField id="email-verified" label="E-mail vérifié" checked={draft.emailVerified}
          help={u.emailVerifiedAt ? `Vérifié le ${formatDate(u.emailVerifiedAt)}.` : "Pas encore. À cocher si le lien de vérification ne lui parvient pas."}
          onChange={(emailVerified) => set({ emailVerified })} testid="checkbox-email-verified" />
        <CheckField id="is-demo" label="Compte de démonstration" checked={draft.isDemo}
          help="Pour un compte fictif ou de test : sa page reste accessible par son lien, mais sort de l'annuaire et de Google."
          onChange={(isDemo) => set({ isDemo })} testid="checkbox-is-demo" />
        <Button type="submit" disabled={!dirty || actions.pending} className="w-full sm:w-auto" data-testid="button-save">
          {actions.pending ? "Enregistrement…" : "Enregistrer"}
        </Button>
      </form>

      <div className="space-y-6">
        <section className="card-naturo">
          <h2 className="mb-4 text-lg">Identité</h2>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-1">
            <Info label="E-mail">{u.email}</Info>
            <Info label="Page publique">/p/{u.slug}</Info>
            <Info label="Inscription">{formatDate(u.createdAt)}</Info>
            <Info label="Configuration terminée">{u.onboardingCompletedAt ? formatDate(u.onboardingCompletedAt) : "Non"}</Info>
            <Info label="Activité">{activity(u).join(", ")}</Info>
          </dl>
        </section>

        <section className="card-naturo space-y-4">
          <h2 className="text-lg">Actions</h2>
          {canExtendTrial(u) && (
            <div>
              <p className="mb-2 text-sm text-muted-foreground">
                {u.plan === "free" ? "Offrir un essai" : "Prolonger l'essai"}{trialNote(u) && ` (${trialNote(u)!.toLowerCase()})`}
              </p>
              <div className="flex flex-wrap gap-2">
                {[7, 30, 90].map((days) => (
                  <Button key={days} variant="outline" disabled={actions.pending} onClick={() => void actions.extendTrial(u, days)}
                    aria-label={`${u.plan === "free" ? "Offrir un essai" : "Prolonger l'essai"} de ${days} jours`} data-testid={`button-extend-${days}`}>
                    {days} jours
                  </Button>
                ))}
              </div>
            </div>
          )}
          {me?.id !== u.id && (
            <div>
              <Button variant="outline" onClick={() => void actions.enterAccount(u)} disabled={actions.pending} data-testid="button-impersonate">
                <LogIn /> Se connecter à sa place
              </Button>
              <p className="mt-2 text-sm text-muted-foreground">Pour l'aider sur son propre écran. Votre session est remplacée pendant une heure.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
