import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { isSessionLoss, OFFLINE_MESSAGE, retryTransient, toApiError } from "./api-error";

const API_BASE = "__PORT_5000__".startsWith("__") ? "" : "__PORT_5000__";

/** Compte connecté. Vidé dès qu'une réponse révèle une session expirée : ProtectedRoute mène alors à la connexion. */
export const SESSION_KEY = ["/api/auth/me"];

async function call(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${url}`, { credentials: "include", ...init });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new Error(OFFLINE_MESSAGE);
  }
  if (isSessionLoss(res.status, url)) queryClient.setQueryData(SESSION_KEY, null);
  return res;
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown,
  opts?: { signal?: AbortSignal },
): Promise<Response> {
  const res = await call(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    signal: opts?.signal,
  });
  if (!res.ok) throw toApiError(res.status, await res.text());
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401 }) =>
  async ({ queryKey }) => {
    const url = queryKey
      .map((k, i) => i === 0 ? String(k) : encodeURIComponent(String(k)))
      .join("/");
    const res = await call(url, {});
    if (on401 === "returnNull" && res.status === 401) return null as any;
    if (!res.ok) throw toApiError(res.status, await res.text());
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // `throw`, pas `null` : une liste vide par défaut (`data: x = []`) ne remplace pas `null`,
      // et une session expirée rendait l'agenda, les clients et les factures tout blancs.
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      retry: retryTransient,
    },
    mutations: { retry: false },
  },
});
