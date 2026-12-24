import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Plus, User, Tag, Search } from "lucide-react";
import { Loading } from "@/components/Loading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/queryClient";
import { normalizeText } from "@shared/solutions";
import type { Client, AiDiscussion } from "@shared/schema";

/** Liste des discussions avec sa recherche : colonne de gauche sur grand écran, panneau à part en dessous. */
export function DiscussionList({
  discussions, clients, selectedId, loading, failed, onNew, onNavigate, filter, setFilter,
}: {
  discussions: AiDiscussion[]; clients: Client[]; selectedId: number | null; loading?: boolean; failed?: boolean;
  onNew: () => void; onNavigate?: () => void; filter: string; setFilter: (v: string) => void;
}) {
  const clientName = useMemo(() => {
    const m = new Map<number, string>();
    clients.forEach((c) => m.set(c.id, `${c.firstName} ${c.lastName}`));
    return m;
  }, [clients]);

  // Recherche dans le contenu des messages (serveur), déclenchée après une courte pause de frappe.
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(filter.trim()), 300);
    return () => clearTimeout(t);
  }, [filter]);
  const { data: hits = [], isError: searchFailed, isFetching: searching } = useQuery<Array<{ discussionId: number; messageId: number; role: string; snippet: string }>>({
    queryKey: ["/api/naturobot/search", q],
    queryFn: async () => (await apiRequest("GET", `/api/naturobot/search?q=${encodeURIComponent(q)}`)).json(),
    enabled: q.length >= 2,
  });
  const titleOf = (id: number) => discussions.find((d) => d.id === id)?.title || "Discussion";

  const f = normalizeText(filter);
  const match = (d: AiDiscussion) =>
    !f || [d.title, d.theme, d.clientId != null ? clientName.get(d.clientId) : null].some((s) => normalizeText(s).includes(f));

  const byClient = new Map<number, AiDiscussion[]>();
  const byTheme = new Map<string, AiDiscussion[]>();
  for (const d of discussions.filter(match)) {
    if (d.clientId != null) {
      if (!byClient.has(d.clientId)) byClient.set(d.clientId, []);
      byClient.get(d.clientId)!.push(d);
    } else {
      const key = d.theme || "Non classé";
      if (!byTheme.has(key)) byTheme.set(key, []);
      byTheme.get(key)!.push(d);
    }
  }

  const inMessages = q.length >= 2 && filter.trim().length >= 2 && (searchFailed || hits.length > 0);
  // Une panne se dit à côté, dans la conversation : la liste n'affirme pas qu'il n'y a rien.
  const nothing = !failed && !inMessages && byClient.size === 0 && byTheme.size === 0 && !searching && q === filter.trim();

  function item(d: AiDiscussion) {
    const active = d.id === selectedId;
    return (
      <Link key={d.id} href={`/app/chat/${d.id}`} onClick={onNavigate} title={d.title} aria-current={active ? "page" : undefined} data-testid={`discussion-${d.id}`}
        className={`ml-4 flex items-center rounded-md px-2 py-1.5 text-sm tactile:min-h-11 ${active ? "bg-secondary font-medium text-primary" : "text-muted-foreground hover:bg-secondary/60"}`}>
        <span className="truncate">{d.title}</span>
      </Link>
    );
  }

  return (
    <>
      <Button onClick={onNew} className="w-full" data-testid="button-new-discussion">
        <Plus /> Nouvelle discussion
      </Button>
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Rechercher…" aria-label="Rechercher dans les discussions" className="pl-8" data-testid="input-filter-discussions" />
      </div>

      {inMessages && (
        <div data-testid="search-results">
          <p className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Search className="h-3.5 w-3.5" aria-hidden="true" /> Dans les messages</p>
          {searchFailed ? (
            <p className="px-1 text-xs text-destructive">La recherche n'a pas abouti. Réessayez.</p>
          ) : hits.map((h) => (
            <Link key={h.messageId} href={`/app/chat/${h.discussionId}`} onClick={onNavigate} data-testid={`search-hit-${h.messageId}`}
              className="block rounded-md px-2 py-1.5 text-xs hover:bg-secondary/60 tactile:min-h-11">
              <span className="block truncate font-medium text-foreground">{titleOf(h.discussionId)}</span>
              <span className="line-clamp-2 text-muted-foreground">{h.snippet.replace(/\*+|#+ |\|/g, "")}</span>
            </Link>
          ))}
        </div>
      )}

      {loading ? <Loading /> : (
        <>
          {byClient.size > 0 && (
            <div>
              <p className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"><User className="h-3.5 w-3.5" aria-hidden="true" /> Par cliente</p>
              {Array.from(byClient.entries()).map(([cid, list]) => (
                <div key={cid} className="mb-1">
                  <p className="truncate px-1 text-sm font-medium">{clientName.get(cid) || "Cliente"}</p>
                  {list.map(item)}
                </div>
              ))}
            </div>
          )}
          {byTheme.size > 0 && (
            <div>
              <p className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Tag className="h-3.5 w-3.5" aria-hidden="true" /> Par thématique</p>
              {Array.from(byTheme.entries()).map(([theme, list]) => (
                <div key={theme} className="mb-1">
                  <p className="truncate px-1 text-sm font-medium">{theme}</p>
                  {list.map(item)}
                </div>
              ))}
            </div>
          )}
          {nothing && <p className="px-1 text-sm text-muted-foreground" data-testid="text-no-discussion">{filter.trim() ? "Aucun résultat" : "Aucune discussion"}</p>}
        </>
      )}
    </>
  );
}
