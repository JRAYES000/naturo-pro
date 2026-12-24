/**
 * server/body-limits.ts — taille des envois JSON.
 *
 * 2 Mo partout. Quelques adresses reçoivent un fichier en base64 : elles ont leur propre
 * limite, et leur corps n'est lu qu'après le contrôle de la session, pour qu'une inconnue
 * ne puisse pas faire avaler 30 Mo au serveur.
 */
import express, { type NextFunction, type Request, type Response } from "express";
import type { AuthedRequest } from "./auth";

const LARGE_BODIES = [
  // Supports de cours du Naturobot : PDF d'environ 20 Mo.
  { methods: ["POST"], path: /^\/api\/admin\/assistant\/documents\/?$/i, parse: express.json({ limit: "30mb" }) },
  // Documents d'une cliente et anciennes notes à importer : 5 Mo de fichier.
  { methods: ["POST"], path: /^\/api\/clients\/\d+\/(documents|import-notes)\/?$/i, parse: express.json({ limit: "8mb" }) },
  // Publications du Studio : l'image de fond d'un carrousel.
  { methods: ["POST", "PATCH"], path: /^\/api\/content\/posts(\/\d+)?\/?$/i, parse: express.json({ limit: "6mb" }) },
];

const largeBody = (req: Request) =>
  LARGE_BODIES.find((b) => b.methods.includes(req.method) && b.path.test(req.path));

const small = express.json({
  limit: "2mb",
  // Le webhook Stripe vérifie sa signature sur le corps brut.
  verify: (req, _res, buf) => {
    (req as Request & { rawBody?: unknown }).rawBody = buf;
  },
});

/** Lecteur global : laisse passer les envois lourds, que `readLargeBody` lit plus loin. */
export function readBody(req: Request, res: Response, next: NextFunction) {
  return largeBody(req) ? next() : small(req, res, next);
}

/** À placer après `attachUser`. */
export function readLargeBody(req: AuthedRequest, res: Response, next: NextFunction) {
  const rule = largeBody(req);
  if (!rule) return next();
  if (!req.userId) return res.status(401).json({ message: "Non authentifié" });
  return rule.parse(req, res, next);
}
