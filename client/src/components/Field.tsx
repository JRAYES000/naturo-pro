import { cloneElement, useId, type ReactElement, type ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface FieldProps {
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  className?: string;
  /** Un seul champ : `<Input>`, `<Textarea>`, `<input>`. Pour une liste Radix, l'`id` va sur `SelectTrigger`. */
  children: ReactElement;
}

/** Champ avec son libellé, son aide et son erreur reliés entre eux (lecteur d'écran, clic sur le libellé). */
export function Field({ label, help, error, optional, className, children }: FieldProps) {
  const auto = useId();
  const id = children.props.id ?? auto;
  const describedBy = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (facultatif)</span>}
      </Label>
      {cloneElement(children, { id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {help && <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
