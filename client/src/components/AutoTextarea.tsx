import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ComponentProps } from "react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** Vrai quand le navigateur ajuste seul la hauteur d'un champ (Chrome, Edge). Ailleurs, on la calcule. */
const AUTO_HEIGHT = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");

/** Zone de texte qui montre tout ce qu'elle contient, sans fenêtre à faire défiler. */
export const AutoTextarea = forwardRef<HTMLTextAreaElement, ComponentProps<typeof Textarea>>(({ className, value, ...props }, ref) => {
  const inner = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => inner.current!, []);
  useLayoutEffect(() => {
    const el = inner.current;
    if (AUTO_HEIGHT || !el) return;
    el.style.height = "auto";
    if (el.scrollHeight) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [value]);
  return <Textarea ref={inner} value={value} className={cn("max-h-none resize-none", className)} {...props} />;
});
AutoTextarea.displayName = "AutoTextarea";
