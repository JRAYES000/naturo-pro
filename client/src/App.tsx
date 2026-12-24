import { Suspense, useEffect, useState, type ComponentType } from "react";
import { Switch, Route, Router, Redirect } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { useHashLocation } from "./lib/hash-location";
import { lazyPage, preloadRoute } from "./lib/lazy-page";
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider, ProtectedRoute } from "@/lib/auth";
import { ConfirmProvider } from "@/hooks/use-confirm";
import { Loading } from "@/components/Loading";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { RouteEffects } from "@/components/RouteEffects";
import { isOnTenantSubdomain } from "@/lib/tenant";
import NotFound from "@/pages/not-found";

// Chaque page a son propre fichier. Celle de l'adresse ouverte est chargée avant le premier
// affichage (preloadOpeningPage) ; les autres le sont quand le pointeur ou le doigt arrive sur
// leur lien du menu, d'où l'adresse donnée en second argument (voir lib/lazy-page.tsx).
const Landing = lazyPage(() => import("@/pages/Landing"));
const PublicPage = lazyPage(() => import("@/pages/PublicPage"));
const BookingFlow = lazyPage(() => import("@/pages/BookingFlow"));
const Login = lazyPage(() => import("@/pages/Login"));
const Register = lazyPage(() => import("@/pages/Register"));
const VerifyEmail = lazyPage(() => import("@/pages/VerifyEmail"));
const ForgotPassword = lazyPage(() => import("@/pages/ForgotPassword"));
const ResetPassword = lazyPage(() => import("@/pages/ResetPassword"));
const BookingManage = lazyPage(() => import("@/pages/BookingManage"));
const AnamnesePublic = lazyPage(() => import("@/pages/AnamnesePublic"));
// Espace cliente (connexion par lien reçu par e-mail).
const PortalLogin = lazyPage(() => import("@/pages/portal/PortalLogin"));
const PortalAccess = lazyPage(() => import("@/pages/portal/PortalAccess"));
const PortalHome = lazyPage(() => import("@/pages/portal/PortalHome"));
const PortalProgramme = lazyPage(() => import("@/pages/portal/PortalProgramme"));

/** Pages de l'espace praticienne. L'ordre compte : « received » n'est pas un numéro de facture. */
const PRIVATE_PAGES: [path: string, Page: ComponentType][] = [
  ["/app", lazyPage(() => import("@/pages/Dashboard"), "/app")],
  ["/app/onboarding", lazyPage(() => import("@/pages/Onboarding"))],
  ["/app/agenda", lazyPage(() => import("@/pages/Agenda"), "/app/agenda")],
  ["/app/clients", lazyPage(() => import("@/pages/Clients"), "/app/clients")],
  ["/app/clients/:id", lazyPage(() => import("@/pages/ClientDetail"))],
  ["/app/notes/sans-rendez-vous/:noteId", lazyPage(() => import("@/pages/ConsultationNote"))],
  ["/app/notes/:appointmentId", lazyPage(() => import("@/pages/ConsultationNote"))],
  ["/app/categories", lazyPage(() => import("@/pages/Categories"), "/app/categories")],
  ["/app/availability", lazyPage(() => import("@/pages/Availability"), "/app/availability")],
  ["/app/public-page", lazyPage(() => import("@/pages/PublicPageEditor"), "/app/public-page")],
  ["/app/settings", lazyPage(() => import("@/pages/Settings"), "/app/settings")],
  ["/app/invoices", lazyPage(() => import("@/pages/Invoices"), "/app/invoices")],
  ["/app/invoices/received", lazyPage(() => import("@/pages/ReceivedInvoices"), "/app/invoices/received")],
  ["/app/invoices/:id", lazyPage(() => import("@/pages/InvoiceEditor"))],
  ["/app/reminders", lazyPage(() => import("@/pages/Reminders"), "/app/reminders")],
  ["/app/email-templates", lazyPage(() => import("@/pages/EmailTemplates"), "/app/email-templates")],
  ["/app/anamnese", lazyPage(() => import("@/pages/Anamnese"), "/app/anamnese")],
  ["/app/programmes", lazyPage(() => import("@/pages/Programmes"), "/app/programmes")],
  ["/app/solutions", lazyPage(() => import("@/pages/Solutions"), "/app/solutions")],
  ["/app/forfaits", lazyPage(() => import("@/pages/Packages"), "/app/forfaits")],
  ["/app/chat/:discussionId?", lazyPage(() => import("@/pages/Chat"), "/app/chat")],
  ["/app/studio-contenu", lazyPage(() => import("@/pages/StudioContenu"), "/app/studio-contenu")],
  ["/app/cadre-legal", lazyPage(() => import("@/pages/CadreLegal"), "/app/cadre-legal")],
  ["/app/naturobot-bibliotheque", lazyPage(() => import("@/pages/SavedReplies"), "/app/naturobot-bibliotheque")],
  // Administration : le serveur refuse (403) si le compte n'est pas administrateur.
  ["/admin/users", lazyPage(() => import("@/pages/admin/AdminUsers"), "/admin/users")],
  ["/admin/users/:id", lazyPage(() => import("@/pages/admin/AdminUserDetail"))],
  ["/admin/assistant", lazyPage(() => import("@/pages/admin/AssistantAdmin"), "/admin/assistant")],
  ["/admin/analytics", lazyPage(() => import("@/pages/admin/AdminAnalytics"), "/admin/analytics")],
];

/** Menu et cadre de l'espace privé, gardés à l'écran pendant qu'une page se charge. */
const AppShell = lazyPage(() => import("@/components/AppShell"));

function PrivatePage({ Page }: { Page: ComponentType }) {
  useEffect(() => { void AppShell.preload().catch(() => {}); }, []);
  return (
    <ProtectedRoute>
      <Suspense fallback={AppShell.isLoaded() ? <AppShell /> : <Loading label="Chargement…" />}>
        <Page />
      </Suspense>
    </ProtectedRoute>
  );
}

const onTenant = isOnTenantSubdomain();

/** Pages publiques en adresse propre, sans hash. Sur le sous-domaine d'une praticienne, l'accueil est sa page. */
function PublicRouter() {
  return (
    <Switch>
      <Route path="/" component={onTenant ? PublicPage : Landing} />
      <Route path="/p/:slug" component={PublicPage} />
      <Route path="/p/:slug/book/:catId?" component={BookingFlow} />
      {onTenant && <Route path="/book/:catId?" component={BookingFlow} />}
      <Route component={NotFound} />
    </Switch>
  );
}

/** Tout ce qui vit derrière `/#/`. Les anciens liens partagés en `/#/p/…` continuent d'y fonctionner. */
function AppRouter() {
  return (
    <Switch>
      <Route path="/" component={onTenant ? PublicPage : Landing} />
      {onTenant && <Route path="/book/:catId?" component={BookingFlow} />}
      <Route path="/login" component={Login} />
      <Route path="/inscription" component={Register} />
      <Route path="/verify-email/:token" component={VerifyEmail} />
      <Route path="/forgot-password" component={ForgotPassword} />
      <Route path="/reset-password/:token" component={ResetPassword} />

      {/* Statistiques fusionnées dans le tableau de bord : les anciens liens restent valables. */}
      <Route path="/app/stats"><Redirect to="/app" /></Route>
      {PRIVATE_PAGES.map(([path, Page]) => (
        <Route key={path} path={path}><PrivatePage Page={Page} /></Route>
      ))}

      <Route path="/p/:slug" component={PublicPage} />
      <Route path="/p/:slug/book/:catId?" component={BookingFlow} />
      {/* `key` : passer d'un rendez-vous à un autre repart d'une page neuve. */}
      <Route path="/manage/:token">{(p) => <BookingManage key={p.token} />}</Route>
      <Route path="/anamnese/:token" component={AnamnesePublic} />
      <Route path="/espace/connexion/:slug" component={PortalLogin} />
      <Route path="/espace/acces/:slug/:token" component={PortalAccess} />
      <Route path="/espace/acces/:token" component={PortalAccess} />
      <Route path="/espace/programme/:id" component={PortalProgramme} />
      <Route path="/espace" component={PortalHome} />

      <Route component={NotFound} />
    </Switch>
  );
}

const hashMode = () => window.location.hash.startsWith("#/");

/** Charge le code de la page demandée avant le premier affichage : pas d'écran d'attente à l'ouverture. */
export async function preloadOpeningPage(): Promise<void> {
  const path = hashMode() ? window.location.hash.slice(1) : window.location.pathname;
  if (/^\/(app|admin)(\/|\?|$)/.test(path)) {
    // Le code arrive pendant que la session se vérifie ; il ne retarde pas l'affichage.
    void AppShell.preload().catch(() => {});
    preloadRoute(path.split("?")[0]);
    return;
  }
  const page =
    path === "/" ? (onTenant ? PublicPage : Landing)
    : /^(\/p\/[^/]+)?\/book(\/|$)/.test(path) ? BookingFlow
    : path.startsWith("/p/") ? PublicPage
    : path === "/login" ? Login
    : null;
  await page?.preload();
}

export default function App() {
  // Un lien `/#/…` suivi depuis une page publique change seulement le hash : le navigateur ne
  // recharge rien, c'est ici que l'on passe d'un routeur à l'autre.
  const [behindHash, setBehindHash] = useState(hashMode);
  useEffect(() => {
    const sync = () => setBehindHash(hashMode());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <Toaster />
      <Router key={behindHash ? "hash" : "chemin"} hook={behindHash ? useHashLocation : undefined}>
        <RouteEffects />
        <AuthProvider>
          <ConfirmProvider>
            <ErrorBoundary>
              <Suspense fallback={<Loading label="Chargement…" />}>
                {behindHash ? <AppRouter /> : <PublicRouter />}
              </Suspense>
            </ErrorBoundary>
          </ConfirmProvider>
        </AuthProvider>
      </Router>
    </QueryClientProvider>
  );
}
