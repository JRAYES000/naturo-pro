import { forwardRef, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

// Tableaux qui défilent dans leur cadre ; lignes horizontales masquées (le modèle en met entre les chapitres).
const components: Components = {
  hr: () => null,
  a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2" />,
  blockquote: ({ node, ...props }) => <blockquote className="my-2 rounded-md border-l-0 bg-secondary/60 px-3 py-1 not-italic text-foreground [&_p]:before:content-none [&_p]:after:content-none" {...props} />,
  code: ({ node, className, ...props }) => <code className={`${className ?? ""} rounded-sm bg-muted px-1 py-0.5 text-[0.85em] before:content-none after:content-none`} {...props} />,
  table: ({ node, ...props }) => (
    <div className="my-2 rounded-lg border border-border overflow-hidden">
      <div className="overflow-x-auto">
        <table className="my-0 w-full text-xs border-collapse [&_tbody_tr:nth-child(even)]:bg-muted/50" {...props} />
      </div>
    </div>
  ),
  th: ({ node, ...props }) => (
    <th className="bg-primary !text-primary-foreground px-2.5 py-1.5 text-left font-semibold whitespace-nowrap" {...props} />
  ),
  td: ({ node, ...props }) => <td className="px-2.5 py-1.5 border-t border-border align-top" {...props} />,
};

/** Réponse de Naturobot mise en forme, la même dans la discussion, la bibliothèque et l'administration. */
export const AssistantMarkdown = forwardRef<HTMLDivElement, { content: string; className?: string; children?: ReactNode }>(
  ({ content, className, children }, ref) => (
    <div ref={ref} className={cn("prose prose-sm max-w-none break-words dark:prose-invert prose-headings:mt-3 prose-headings:mb-1 prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5 prose-strong:text-foreground prose-pre:bg-muted prose-pre:text-foreground", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{content}</ReactMarkdown>
      {children}
    </div>
  ),
);
AssistantMarkdown.displayName = "AssistantMarkdown";
