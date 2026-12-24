/**
 * Adresse publique de l'application, pour les liens envoyés aux clientes. Une variable absente en
 * production ne doit jamais produire un lien vers l'ordinateur local.
 */
export function appUrl(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.APP_URL || env.PUBLIC_URL
    || (env.NODE_ENV === "production" ? "https://app.ecole-naturo.fr" : "http://localhost:3000");
  return base.replace(/\/+$/, "");
}
