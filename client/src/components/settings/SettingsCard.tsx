import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Switch } from "@/components/ui/switch";

/** Carte de Paramètres : nommée par son usage, le service qui la fait marcher en sous-titre. */
export function SettingsCard({ icon: Icon, title, description, testid, children }: {
  icon: LucideIcon; title: string; description?: ReactNode; testid?: string; children: ReactNode;
}) {
  return (
    <section className="card-naturo space-y-5" data-testid={testid}>
      <div>
        <div className="flex items-center gap-2">
          <Icon className="h-5 w-5 shrink-0 text-heading" aria-hidden="true" />
          <h3 className="text-lg">{title}</h3>
        </div>
        {description && <p className="mt-1 max-w-[75ch] text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/** Interrupteur avec son titre et son explication. Il s'enregistre tout de suite. */
export function SettingSwitch({ id, title, description, checked, disabled, onChange, testid }: {
  id: string; title: string; description?: ReactNode; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; testid: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <label id={`${id}-label`} htmlFor={id} className="cursor-pointer font-semibold">{title}</label>
        {description && <p id={`${id}-help`} className="text-sm text-muted-foreground">{description}</p>}
      </div>
      <Switch id={id} aria-labelledby={`${id}-label`} aria-describedby={description ? `${id}-help` : undefined} checked={checked} disabled={disabled} onCheckedChange={onChange} data-testid={testid} />
    </div>
  );
}
