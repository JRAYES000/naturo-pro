/** Choix d'une cliente par recherche : nom ou e-mail, rangées par prénom. Les fiches archivées n'apparaissent que si elles sont déjà choisies. */
import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import type { Client } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

interface ClientComboboxProps {
  clients: Client[];
  /** Identifiant en texte, vide sans cliente. */
  value: string;
  onChange: (value: string) => void;
  /** Première ligne de la liste, pour n'en choisir aucune. */
  emptyLabel?: string;
  id?: string;
  disabled?: boolean;
  testid?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

export function ClientCombobox({ clients, value, onChange, emptyLabel = "Nouvelle personne", testid = "select-client", ...trigger }: ClientComboboxProps) {
  const [open, setOpen] = useState(false);
  const selected = clients.find((c) => String(c.id) === value);
  const sorted = useMemo(() => [...clients].sort((a, b) =>
    a.firstName.localeCompare(b.firstName, "fr") || a.lastName.localeCompare(b.lastName, "fr")), [clients]);
  const pick = (next: string) => { onChange(next); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          {...trigger}
          type="button"
          variant="ghost"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full justify-between border-input bg-card px-3 text-left font-normal tactile:h-11 aria-[invalid=true]:border-destructive"
          data-testid={testid}
        >
          <span className="truncate">{selected ? `${selected.firstName} ${selected.lastName}` : emptyLabel}</span>
          <ChevronsUpDown className="shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput placeholder="Rechercher une cliente…" data-testid="input-client-search" />
          <CommandList>
            <CommandEmpty>Aucune cliente à ce nom.</CommandEmpty>
            <CommandGroup>
              <CommandItem value={emptyLabel} onSelect={() => pick("")}>
                <Check className={cn("h-4 w-4", value && "opacity-0")} />
                {emptyLabel}
              </CommandItem>
              {sorted.filter((c) => !c.archivedAt || String(c.id) === value).map((c) => (
                <CommandItem
                  key={c.id}
                  value={`${c.firstName} ${c.lastName} ${c.email || ""} ${c.companyName || ""} ${c.id}`}
                  onSelect={() => pick(String(c.id))}
                  data-testid={`client-option-${c.id}`}
                >
                  <Check className={cn("h-4 w-4 shrink-0", value !== String(c.id) && "opacity-0")} />
                  <span className="truncate">{c.firstName} {c.lastName}</span>
                  {c.email && <span className="ml-auto max-w-[45%] truncate text-xs text-muted-foreground">{c.email}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
