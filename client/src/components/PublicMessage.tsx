import { useEffect, type CSSProperties, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

interface PublicMessageProps {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  /** Boutons ou liens. Une page sans issue laisse la cliente bloquée : toujours en proposer un. */
  action?: ReactNode;
  /** Couleurs de la praticienne (`brandThemeVars`). */
  style?: CSSProperties;
  testid?: string;
}

/** Page publique réduite à un message : lien expiré, page introuvable, demande envoyée… */
export function PublicMessage({ icon: Icon, title, children, action, style, testid }: PublicMessageProps) {
  // L'onglet dit la même chose que la page ; il reprend son titre si le message disparaît.
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => { if (document.title === title) document.title = before; };
  }, [title]);
  return (
    <main className="leaf-bg flex min-h-screen items-center justify-center px-4 py-10" style={style} data-testid={testid}>
      <div className="card-naturo w-full max-w-md text-center">
        {Icon && (
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-primary">
            <Icon className="h-6 w-6" aria-hidden="true" />
          </div>
        )}
        <h1 className="text-2xl">{title}</h1>
        {children && <div className="mt-2 space-y-2 text-muted-foreground">{children}</div>}
        {action && <div className="mt-6 flex flex-col items-stretch gap-2">{action}</div>}
      </div>
    </main>
  );
}
