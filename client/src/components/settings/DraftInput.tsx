import type { ComponentProps, ReactNode } from "react";
import { Field } from "@/components/Field";
import { Input } from "@/components/ui/input";
import { fieldId, MAX_LENGTH, type DraftProps, type SettingsDraft } from "./settings-draft";

type TextKey = { [K in keyof SettingsDraft]: SettingsDraft[K] extends string ? K : never }[keyof SettingsDraft];

/** Champ de texte relié au brouillon de Paramètres. */
export function DraftInput({ form, name, label, help, optional, className, testid, ...input }: {
  form: DraftProps; name: TextKey; label: ReactNode; help?: ReactNode; optional?: boolean; testid: string;
} & Omit<ComponentProps<typeof Input>, "form" | "name">) {
  return (
    <Field label={label} help={help} optional={optional} error={form.errorOf(name)} className={className}>
      <Input
        {...input}
        id={fieldId(name)}
        maxLength={MAX_LENGTH[name]}
        value={form.draft[name]}
        onChange={(e) => form.edit({ [name]: e.target.value })}
        data-testid={testid}
      />
    </Field>
  );
}
