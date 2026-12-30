/**
 * server/test-support.ts — outils des tests de routes : une application Express avec la vraie
 * session, des comptes jetables et un faux Stripe. Jamais importé par l'application.
 */
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import type { AddressInfo } from "node:net";
import type { User } from "@shared/schema";
import { attachUser, createSessionFor, hashPassword, SESSION_COOKIE } from "./auth";
import { readBody } from "./body-limits";
import { storage } from "./storage";

export const TEST_PASSWORD = "MotDePasse123";

/** Service d'envoi absent : aucun test ne doit pouvoir écrire à quelqu'un. */
for (const k of ["EMAILIT_API_KEY", "RESEND_API_KEY"]) delete process.env[k];
process.env.EMAIL_ALLOW_TEST_ADDRESSES = "1";

const created: number[] = [];

export async function createTestUser(extra: Partial<User> = {}): Promise<User> {
  const tag = `${process.pid}-${Date.now()}-${created.length}`;
  const u = await storage.createUser({
    email: `test-${tag}@example.invalid`, passwordHash: hashPassword(TEST_PASSWORD), googleId: null,
    name: "Compte Essai", slug: `test-${tag}`, bio: "", photoUrl: null, phone: null, specialties: "[]",
    address: null, city: null, plan: "trial", trialEndsAt: Date.now() + 20 * 86400000, createdAt: Date.now(),
    emailVerifiedAt: Date.now(),
    ...extra,
  } as any);
  created.push(u.id);
  return u;
}

export async function deleteTestUsers(): Promise<void> {
  for (const id of created.splice(0)) await storage.deleteUserCascade(id);
}

export async function startTestApp(register: (app: Express) => void) {
  const app = express();
  app.use(readBody);
  app.use(cookieParser());
  app.use("/api", attachUser);
  register(app);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (cookie: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await r.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* réponse en texte */ }
    return { status: r.status, data, text, headers: r.headers };
  };
  return {
    anonymous: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => call("", method, path, body, headers),
    /** Appels au nom d'un compte, avec une vraie session. */
    as: async (user: { id: number }) => {
      const cookie = `${SESSION_COOKIE}=${await createSessionFor(user.id)}`;
      return (method: string, path: string, body?: unknown) => call(cookie, method, path, body);
    },
    close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }),
  };
}

type StripeCall = { method: string; path: string; params: URLSearchParams; headers: Headers };

/** Remplace l'API Stripe : `answer` rend le corps, ou `{ status, body }` pour une erreur. */
export function fakeStripe(answer: (call: StripeCall) => any) {
  const calls: StripeCall[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(String(input?.url ?? input));
    if (url.hostname === "127.0.0.1") return real(input, init);
    if (url.hostname !== "api.stripe.com") throw new Error(`Appel extérieur interdit en test : ${url.hostname}`);
    const call = {
      method: init.method ?? "GET", path: url.pathname.replace("/v1", ""),
      params: init.body ? new URLSearchParams(init.body) : url.searchParams, headers: new Headers(init.headers),
    };
    calls.push(call);
    const r = await answer(call);
    const { status, body } = r?.status && r?.body ? r : { status: 200, body: r };
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}
