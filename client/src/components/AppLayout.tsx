import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  LayoutDashboard, Calendar, Users, Globe, Settings, LogOut,
  ExternalLink, Receipt, Shield, ClipboardList,
  BarChart2, Leaf, Sparkles, BookOpen, Menu,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Logo } from "./Logo";
import { TrialBanner } from "./TrialBanner";
import { MAIN_ID } from "./RouteEffects";
import { useAuth, type AuthUser } from "@/lib/auth";
import { apiRequest } from "@/lib/queryClient";
import { preloadRoute } from "@/lib/lazy-page";
import { useToast } from "@/hooks/use-toast";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { DOMAIN_TONES, type DomainTone } from "@/components/SubNav";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  match?: string[];
  tone?: DomainTone;
  testId?: string;
  /** Page de la rubrique ouverte à un compte gratuit, quand la principale est réservée à l'abonnement. */
  freeHref?: string;
};

// Les pages regroupées gardent leur adresse et s'atteignent par la sous-navigation (SubNav) en
// tête de page ; `match` liste les pages sœurs, pour que l'entrée reste allumée.
const NAV_ITEMS: NavItem[] = [
  { href: "/app", label: "Tableau de bord", icon: LayoutDashboard, exact: true, tone: "brand" },
  { href: "/app/agenda", label: "Agenda", icon: Calendar, tone: "agenda" },
  { href: "/app/clients", label: "Clientes", icon: Users, match: ["/app/notes"], tone: "clients", testId: "nav-clients" },
  { href: "/app/invoices", label: "Factures", icon: Receipt, tone: "factures" },
  { href: "/app/anamnese", label: "Suivi", icon: ClipboardList, match: ["/app/programmes", "/app/forfaits"], tone: "suivi" },
  { href: "/app/chat", label: "Naturobot", icon: Sparkles, match: ["/app/studio-contenu", "/app/naturobot-bibliotheque"], tone: "naturobot" },
  { href: "/app/solutions", label: "Ressources", icon: Leaf, match: ["/app/cadre-legal"], tone: "ressources", freeHref: "/app/cadre-legal" },
  { href: "/app/public-page", label: "Ma page publique", icon: Globe, match: ["/app/categories", "/app/availability"], tone: "page-publique" },
  { href: "/app/settings", label: "Paramètres", icon: Settings, match: ["/app/reminders", "/app/email-templates"], tone: "parametres" },
];

// Visible d'une administratrice seulement ; le serveur vérifie à chaque requête.
const ADMIN_ITEMS: NavItem[] = [
  { href: "/admin/users", label: "Comptes (admin)", icon: Shield, testId: "nav-admin" },
  { href: "/admin/assistant", label: "Naturobot (admin)", icon: BookOpen, testId: "nav-admin-assistant" },
  { href: "/admin/analytics", label: "Conversion (admin)", icon: BarChart2, testId: "nav-admin-analytics" },
];

const isActive = (item: NavItem, location: string) =>
  item.exact ? location === item.href : [item.href, ...(item.match ?? [])].some((p) => location.startsWith(p));

function initials(name?: string) {
  return (
    (name || "")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?"
  );
}

const rowClass =
  "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tactile:min-h-11";

function NavLinks({ items, location, free = false, onNavigate }: { items: NavItem[]; location: string; free?: boolean; onNavigate?: () => void }) {
  return (
    <ul className="space-y-1">
      {items.map((item) => {
        const active = isActive(item, location);
        const Icon = item.icon;
        const href = free && item.freeHref ? item.freeHref : item.href;
        const preload = () => preloadRoute(href);
        return (
          <li key={item.href}>
            <Link
              href={href}
              onClick={onNavigate}
              onPointerEnter={preload}
              onPointerDown={preload}
              onFocus={preload}
              className={`${rowClass} ${
                active ? "bg-primary text-primary-foreground" : "text-foreground/80 hover:bg-secondary hover:text-primary"
              }`}
              data-testid={item.testId ?? `nav-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
              aria-current={active ? "page" : undefined}
            >
              {/* Icône teintée par domaine (repère de zone) ; blanche quand l'entrée est active. */}
              <Icon
                className={`h-4 w-4 shrink-0 ${active ? "" : item.tone ? DOMAIN_TONES[item.tone].icon : "text-muted-foreground"}`}
                aria-hidden="true"
              />
              <span className="truncate">{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Navigation({ user, location, onNavigate, onLogout }: {
  user: AuthUser | null;
  location: string;
  onNavigate?: () => void;
  onLogout: () => void;
}) {
  return (
    // Le compte défile avec le menu : sur un écran bas, il ne laissait que deux entrées visibles.
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <nav aria-label="Menu principal" className="flex-1 shrink-0 px-3 py-4">
        <NavLinks items={NAV_ITEMS} location={location} free={user?.hasFullAccess === false} onNavigate={onNavigate} />
        {user?.isAdmin && (
          <div className="mt-4 border-t border-sidebar-border pt-4">
            <NavLinks items={ADMIN_ITEMS} location={location} onNavigate={onNavigate} />
          </div>
        )}
      </nav>
      <div className="shrink-0 space-y-1 border-t border-sidebar-border p-3">
        {user && (
          <div className="mb-1 flex items-center gap-3 px-2 py-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-bold text-primary" aria-hidden="true">
              {initials(user.name)}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-heading" title={user.name}>{user.name}</p>
              <p className="truncate text-xs text-muted-foreground" title={user.email}>{user.email}</p>
            </div>
          </div>
        )}
        {user?.publicPageEnabled && (
          <a
            href={`/p/${user.slug}`}
            target="_blank"
            rel="noreferrer"
            onClick={onNavigate}
            className={`${rowClass} text-muted-foreground hover:bg-secondary hover:text-primary`}
            data-testid="link-public-page"
          >
            <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
            Voir ma page publique
          </a>
        )}
        <button
          type="button"
          onClick={onLogout}
          className={`${rowClass} text-muted-foreground hover:bg-destructive/10 hover:text-destructive`}
          data-testid="button-logout"
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          Déconnexion
        </button>
      </div>
    </div>
  );
}

interface AppLayoutProps {
  children: ReactNode;
  /** Agenda, discussion : toute la largeur de l'écran. Les autres pages partagent le même gabarit. */
  wide?: boolean;
  /** Page réservée à l'abonnement, affichée à un compte qui ne l'a pas. */
  locked?: boolean;
}

export function AppLayout({ children, wide = false, locked = false }: AppLayoutProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const main = useRef<HTMLElement>(null);

  // Titre de l'onglet : la rubrique, que PageHeader précise ensuite avec le titre de la page.
  useLayoutEffect(() => {
    const current = [...NAV_ITEMS, ...ADMIN_ITEMS].find((item) => isActive(item, location));
    if (current) document.title = `${current.label} · Naturo Pro`;
  }, [location]);

  async function logout() {
    try {
      await apiRequest("POST", "/api/auth/logout");
    } catch (e) {
      toast({ title: "Déconnexion impossible", description: (e as Error).message, variant: "destructive" });
      return;
    }
    // Rechargement complet : rien des dossiers consultés ne reste en mémoire.
    window.location.assign("/");
  }

  return (
    <div className="flex min-h-screen bg-background">
      {/* Pas une ancre : derrière le hash, `#contenu` serait lu comme une page. */}
      <button
        type="button"
        onClick={() => main.current?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        Aller au contenu
      </button>

      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex">
        <div className="border-b border-sidebar-border px-5 py-4">
          <Link href="/app" className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Tableau de bord" data-testid="link-logo">
            <Logo />
          </Link>
        </div>
        <Navigation user={user} location={location} onLogout={logout} />
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-card px-4 py-2 md:hidden">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                className="-ml-2 inline-flex h-11 w-11 items-center justify-center rounded-md text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Ouvrir le menu"
                data-testid="button-open-menu"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
            </SheetTrigger>
            <SheetContent side="left" className="flex w-72 max-w-[85vw] flex-col gap-0 bg-sidebar p-0">
              <SheetTitle className="sr-only">Menu</SheetTitle>
              <div className="border-b border-sidebar-border px-5 py-4">
                <Logo />
              </div>
              <Navigation
                user={user}
                location={location}
                onNavigate={() => setMobileOpen(false)}
                onLogout={() => { setMobileOpen(false); void logout(); }}
              />
            </SheetContent>
          </Sheet>
          <Link href="/app" className="inline-flex min-h-11 items-center" aria-label="Tableau de bord">
            <Logo />
          </Link>
        </header>

        <main id={MAIN_ID} ref={main} tabIndex={-1} className="px-4 py-6 focus:outline-none sm:px-6 lg:px-10 lg:py-8">
          <div className={`mx-auto w-full ${wide ? "max-w-[1400px]" : "max-w-6xl"}`}>
            <TrialBanner locked={locked} />
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
