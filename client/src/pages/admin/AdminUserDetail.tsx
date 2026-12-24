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
import { useConfirm } from "@/hooks/use-confirm";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { PLAN_STATUS } from "@/lib/status";
import { AdminLoadError, PlanBadge, canExtendTrial, trialNote, useAccountActions, type AdminUser } from "./accounts";

function toLocalInput(ts?: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const draftFrom = (u: AdminUser) => ({
  plan: u.plan || "trial",
  trialEndsAt: toLocalInput(u.trialEndsAt),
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
        actions={u && <PlanBadge user={u} />}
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
      trialEndsAt: draft.trialEndsAt ? new Date(draft.trialEndsAt).getTime() : null,
      emailVerifiedAt: draft.emailVerified ? u.emailVerifiedAt || Date.now() : null,
    });
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <form className="card-naturo space-y-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <h2 className="text-lg">Formule et accès</h2>
        <Field label="Formule">
          <select
            value={draft.plan}
            onChange={(e) => set({ plan: e.target.value })}
            className="h-9 w-full rounded-md border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 tactile:h-11 md:text-sm"
            data-testid="select-plan"
          >
            {["free", "trial", "active", "suspended"].map((p) => <option key={p} value={p}>{PLAN_STATUS[p].label}</option>)}
          </select>
        </Field>
        <Field label="Fin de l'essai" help="Sans date de fin, un compte en essai garde un accès illimité.">
          <Input
            type="datetime-local"
            value={draft.trialEndsAt}
            onChange={(e) => set({ trialEndsAt: e.target.value })}
            data-testid="input-trial-ends"
          />
        </Field>
        <CheckField id="email-verified" label="E-mail vérifié" checked={draft.emailVerified}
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
            <Info label="E-mail vérifié">{u.emailVerifiedAt ? formatDate(u.emailVerifiedAt) : "Non"}</Info>
            <Info label="Configuration terminée">{u.onboardingCompletedAt ? formatDate(u.onboardingCompletedAt) : "Non"}</Info>
            <Info label="Activité">
              {u._stats.appointments} rendez-vous, {u._stats.clients} clientes, {u._stats.invoices} factures
            </Info>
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
          {!u.emailVerifiedAt && (
            <Button variant="outline" disabled={actions.pending} onClick={() => actions.save(u, { emailVerifiedAt: Date.now() })} data-testid="button-force-email-verified">
              Marquer l'e-mail comme vérifié
            </Button>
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
