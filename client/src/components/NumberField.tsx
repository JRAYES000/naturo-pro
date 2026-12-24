/**
 * Champs de nombre qui laissent taper : le texte saisi reste tel quel, la valeur suit à chaque
 * frappe, la remise en forme attend la sortie du champ. Un champ vide vaut `null`, jamais 0 en douce.
 */
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cleanDecimal, formatDecimal, parseDecimal } from "@/lib/number-input";

type InputProps = Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type" | "inputMode">;
type NumberFieldProps = InputProps & { value: number | null; onValueChange: (value: number | null) => void; decimals?: number };

export function NumberField({ value, onValueChange, decimals = 0, onBlur, ...props }: NumberFieldProps) {
  const [text, setText] = useState(value === null ? "" : formatDecimal(value, decimals));

  // Valeur changée d'ailleurs (chargement, réinitialisation) : le texte suit.
  useEffect(() => {
    setText((shown) => (parseDecimal(shown) === value ? shown : value === null ? "" : formatDecimal(value, decimals)));
  }, [value, decimals]);

  return (
    <Input
      {...props}
      type="text"
      inputMode={decimals ? "decimal" : "numeric"}
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const next = cleanDecimal(e.target.value, decimals);
        setText(next);
        onValueChange(parseDecimal(next));
      }}
      onBlur={(e) => {
        const n = parseDecimal(text);
        setText(n === null ? "" : formatDecimal(n, decimals));
        onBlur?.(e);
      }}
    />
  );
}

/** Prix en euros à l'écran, en centimes dans les données. */
export function PriceField({ cents, onCentsChange, ...props }: InputProps & { cents: number | null; onCentsChange: (cents: number | null) => void }) {
  return (
    <NumberField
      {...props}
      decimals={2}
      value={cents === null ? null : cents / 100}
      onValueChange={(euros) => onCentsChange(euros === null ? null : Math.round(euros * 100))}
    />
  );
}
