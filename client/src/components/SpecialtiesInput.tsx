import { useState, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";

/**
 * Champ de saisie de spécialités sous forme de "chips" (tags).
 *
 * Remplace l'ancien <Input> à virgules qui était cassé : taper une virgule
 * déclenchait un split + filter(Boolean) qui effaçait la virgule à chaque frappe,
 * rendant impossible la saisie de plusieurs spécialités.
 *
 * Ici : on tape un libellé puis Entrée / virgule / point-virgule pour valider le
 * tag. Backspace sur champ vide retire le dernier tag. Les doublons (insensibles
 * à la casse) sont ignorés. La valeur reste un string[] — aucun changement backend.
 */
export function SpecialtiesInput({
  id,
  value,
  onChange,
  suggestions = [],
  placeholder = "Tapez une spécialité puis Entrée…",
}: {
  id?: string;
  value: string[];
  onChange: (next: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
}) {
  const [input, setInput] = useState("");

  /** Une liste collée d'un coup (« sommeil, stress ») donne une étiquette par spécialité. Doublons ignorés. */
  function addTags(raw: string) {
    const next = [...value];
    for (const tag of raw.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean)) {
      if (!next.some((v) => v.toLowerCase() === tag.toLowerCase())) next.push(tag);
    }
    if (next.length > value.length) onChange(next);
    setInput("");
  }

  function removeTag(idx: number) {
    onChange(value.filter((_, i) => i !== idx));
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === "," || e.key === ";") {
      e.preventDefault();
      addTags(input);
    } else if (e.key === "Backspace" && input === "" && value.length > 0) {
      removeTag(value.length - 1);
    }
  }

  // Suggestions non encore sélectionnées
  const remaining = suggestions.filter(
    (s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()),
  );

  return (
    <div>
      <div
        className="flex flex-wrap items-center gap-2 rounded-md border border-input bg-card px-3 py-2 min-h-11 focus-within:ring-2 focus-within:ring-ring"
        data-testid="chips-specialties"
      >
        {value.map((tag, idx) => (
          <span
            key={`${tag}-${idx}`}
            className="inline-flex items-center gap-1 bg-secondary text-primary text-sm font-bold px-2.5 py-1 rounded-full"
            data-testid={`chip-specialty-${idx}`}
          >
            {tag}
            <button
              type="button"
              onClick={() => removeTag(idx)}
              className="hover:text-destructive tactile:-my-1 tactile:-mr-2 tactile:p-2"
              aria-label={`Retirer ${tag}`}
              data-testid={`button-remove-specialty-${idx}`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          id={id}
          className="min-w-[140px] flex-1 bg-transparent py-1 text-base outline-none placeholder:text-muted-foreground tactile:min-h-11 md:text-sm"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => addTags(input)}
          placeholder={value.length === 0 ? placeholder : ""}
          data-testid="input-specialties"
        />
      </div>

      {remaining.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2">
          {remaining.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => addTags(s)}
              className="inline-flex items-center gap-1 rounded-full border border-input px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-primary tactile:min-h-11"
              data-testid={`suggestion-specialty-${s}`}
            >
              <Plus className="h-3 w-3" aria-hidden="true" /> {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
