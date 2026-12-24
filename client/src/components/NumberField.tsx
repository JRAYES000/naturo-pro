/**
 * Champs de nombre qui laissent taper : le texte saisi reste tel quel, la valeur suit à chaque
 * frappe, la remise en forme attend la sortie du champ. Un champ vide vaut `null`, jamais 0 en douce.
 */
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cleanDecimal, formatDecimal, parseDecimal } from "@/lib/number-input";

type InputProps = Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type" | "inputMode">;
type NumberFieldProps = InputProps & {
  value: number | null;
  onValueChange: (value: number | null) => void;
  decimals?: number;
  /** Garde un signe moins au lieu de l'effacer sans rien dire : à l'écran d'accepter ou de refuser la valeur. */
  signed?: boolean;
};
type PriceFieldProps = Omit<NumberFieldProps, "value" | "onValueChange" | "decimals"> & {
  cents: number | null;
  onCentsChange: (cents: number | null) => void;
};

function parseSigned(text: string): number | null {
  if (!text.startsWith("-")) return parseDecimal(text);
  const n = parseDecimal(text.slice(1));
  return n === null ? null : -n;
}

export function NumberField({ value, onValueChange, decimals = 0, signed = false, onBlur, ...props }: NumberFieldProps) {
  const [text, setText] = useState(value === null ? "" : formatDecimal(value, decimals));

  // Valeur changée d'ailleurs (chargement, réinitialisation) : le texte suit.
  useEffect(() => {
    setText((shown) => (parseSigned(shown) === value ? shown : value === null ? "" : formatDecimal(value, decimals)));
  }, [value, decimals]);

  return (
    <Input
      {...props}
      type="text"
      inputMode={decimals ? "decimal" : "numeric"}
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const minus = signed && /^\s*[-−–]/.test(e.target.value) ? "-" : "";
        const next = minus + cleanDecimal(e.target.value, decimals);
        setText(next);
        onValueChange(parseSigned(next));
      }}
      onBlur={(e) => {
        const n = parseSigned(text);
        setText(n === null ? "" : formatDecimal(n, decimals));
        onBlur?.(e);
      }}
    />
  );
}

/** Prix en euros à l'écran, en centimes dans les données. */
export function PriceField({ cents, onCentsChange, ...props }: PriceFieldProps) {
  return (
    <NumberField
      {...props}
      decimals={2}
      value={cents === null ? null : cents / 100}
      onValueChange={(euros) => onCentsChange(euros === null ? null : Math.round(euros * 100))}
    />
  );
}
