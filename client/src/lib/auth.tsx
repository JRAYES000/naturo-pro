import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { useQuery, type QueryObserverResult } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { RefreshCw } from "lucide-react";
import { getQueryFn, queryClient, SESSION_KEY } from "@/lib/queryClient";
import { Loading } from "@/components/Loading";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export type AuthUser = {
  id: number; email: string; name: string; slug: string; bio?: string;
  photoUrl?: string | null; phone?: string | null; specialties?: string;
  address?: string | null; city?: string | null;
  publicPageEnabled?: boolean; emailRemindersEnabled?: boolean;
  primaryColor?: string; accentColor?: string;
  themePreference?: string;
  plan?: string;
  trialEndsAt?: number | null;
  emailVerifiedAt?: number | null;
  /** Nouvelle adresse demandée, en attente du clic sur le lien reçu. */
  pendingEmail?: string | null;
  /** Dernier état connu chez Stripe (« past_due » : prélèvement refusé, relances en cours). */
  subscriptionStatus?: string | null;
  createdAt?: number;
  onboardingCompletedAt?: number | null;
  daysUntilTrialEnds?: number;
  /** Lot 1 — calculé par le serveur (publicUser) : abonné ou essai en cours. */
  hasFullAccess?: boolean;
  /** Accès à l'administration. Affichage seulement : le serveur vérifie à chaque requête. */
  isAdmin?: boolean;
  /** Compte que l'application refuse de supprimer (démonstration, administration). */
  isProtected?: boolean;
};

type Session = { user: AuthUser } | null;

type AuthCtx = {
  user: AuthUser | null;
  /** Vrai tant que le serveur n'a pas répondu : l'absence de session n'est pas encore établie. */
  isLoading: boolean;
  isFetching: boolean;
  /** Le serveur n'a jamais pu répondre. */
  isError: boolean;
  refetch: () => Promise<QueryObserverResult<Session>>;
};

const Ctx = createContext<AuthCtx | null>(null);

/** Les pages publiques n'ont pas à demander qui est connectée. */
const NEEDS_SESSION = /^\/(app|admin|login|inscription|verify-email)(\/|$)/;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [route] = useLocation();
  const { data, isError, isFetching, refetch } = useQuery<Session>({
    queryKey: SESSION_KEY,
    queryFn: getQueryFn({ on401: "returnNull" }),
    enabled: NEEDS_SESSION.test(route),
    staleTime: 60_000,
    // Au retour sur l'onglet : une session fermée ailleurs se voit avant de commencer à écrire,
    // et une reconnexion faite dans un autre onglet est reprise ici.
    refetchOnWindowFocus: (query) => (query.state.data === null ? "always" : true),
    // Le serveur redémarre à chaque mise en ligne.
    retry: 2,
  });

  // Un autre compte a pris la place dans un autre onglet : repartir d'une page vierge.
  const knownId = useRef<number | null>(null);
  useEffect(() => {
    if (!data) return;
    if (knownId.current !== null && knownId.current !== data.user.id) window.location.reload();
    knownId.current = data.user.id;
  }, [data]);

  // Thème du compte. Sans compte ou sans choix, le thème clair.
  const dark = data?.user.themePreference === "dark";
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  return (
    <Ctx.Provider
      value={{
        user: data?.user ?? null,
        isLoading: data === undefined && !isError,
        isFetching,
        isError: data === undefined && isError,
        refetch,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthCtx {
  const auth = useContext(Ctx);
  if (!auth) throw new Error("useAuth s'utilise sous AuthProvider");
  return auth;
}

const ONBOARDING_OFFERED_MS = 7 * 24 * 3600 * 1000;

/**
 * Configuration guidée proposée à la connexion d'un compte tout neuf qui l'a laissée en plan.
 * Passé une semaine, la praticienne utilise déjà l'application : on ne l'y renvoie plus.
 */
export function needsOnboarding(user: AuthUser): boolean {
  return !user.onboardingCompletedAt && Date.now() - (user.createdAt ?? 0) < ONBOARDING_OFFERED_MS;
}

/** Page demandée avant la connexion, rouverte juste après. En mémoire : rien ne reste dans le navigateur. */
let requestedRoute: string | null = null;

export function takeRequestedRoute(user: AuthUser): string {
  // Le tableau de bord fait partie de l'abonnement : un compte gratuit arrive sur son agenda.
  const route = requestedRoute ?? (user.hasFullAccess === false ? "/app/agenda" : "/app");
  requestedRoute = null;
  return route;
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, isLoading, isFetching, isError, refetch } = useAuth();
  const [route, navigate] = useLocation();
  // Une page déjà ouverte reste en place si la session se ferme : la saisie en cours n'est pas perdue.
  const opened = useRef(false);
  if (user) opened.current = true;

  // `isFetching` : juste après la connexion, le compte arrive avec une requête de retard.
  const signedOut = !user && !isLoading && !isFetching && !isError;
  useEffect(() => {
    if (!signedOut || opened.current) return;
    requestedRoute = route + window.location.search;
    navigate("/login", { replace: true });
  }, [signedOut, route, navigate]);

  // Reconnectée dans un autre onglet : ce que la page n'avait pas pu lire est relu.
  const wasSignedOut = useRef(false);
  useEffect(() => {
    if (user && wasSignedOut.current) {
      void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
    }
    wasSignedOut.current = signedOut;
  }, [user, signedOut]);

  if (!opened.current) {
    return isError
      ? <ServerUnreachable retrying={isFetching} onRetry={() => void refetch()} />
      : <Loading label="Chargement…" className="min-h-screen" />;
  }
  return (
    <>
      {children}
      <SessionExpired open={signedOut} onResume={() => void refetch()} />
    </>
  );
}

function ServerUnreachable({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div className="min-h-screen flex items-center justify-center leaf-bg px-4 py-10">
      <div className="card-naturo w-full max-w-md" role="alert">
        <h1 className="text-2xl mb-2">Connexion au serveur impossible</h1>
        <p className="text-muted-foreground mb-6">
          Vérifiez votre réseau, puis réessayez. Vos données sont en sécurité et vous restez connectée.
        </p>
        <Button size="lg" onClick={onRetry} disabled={retrying} data-testid="button-retry-session">
          <RefreshCw className={retrying ? "animate-spin" : ""} /> {retrying ? "Nouvel essai…" : "Réessayer"}
        </Button>
      </div>
    </div>
  );
}

function SessionExpired({ open, onResume }: { open: boolean; onResume: () => void }) {
  return (
    <AlertDialog open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Votre session a expiré</AlertDialogTitle>
          <AlertDialogDescription>
            Reconnectez-vous dans un nouvel onglet, puis revenez ici : votre page et ce que vous avez saisi n'ont pas bougé.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={onResume} data-testid="button-resume-session">Je suis reconnectée</Button>
          <Button asChild>
            <a href="/login" target="_blank" rel="noopener" data-testid="link-login-again">Me reconnecter</a>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
