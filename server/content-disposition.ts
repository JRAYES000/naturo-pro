/**
 * En-tête de téléchargement d'un fichier au nom libre. Le nom exact part dans `filename*`
 * (RFC 6266) ; `filename` porte une version sans accents pour les vieux navigateurs, et ni
 * guillemet ni retour à la ligne venus du nom ne peuvent toucher l'en-tête.
 */
export function contentDisposition(type: "attachment" | "inline", filename: string): string {
  const name = filename.replace(/[\u0000-\u001f\u007f]/g, " ").trim() || "document";
  const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/["\\/]/g, "_").replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Type MIME annoncé par le poste qui a envoyé le fichier : repris seulement s'il est bien formé. */
export const MIME_TYPE_RE = /^[\w.+-]+\/[\w.+-]+$/;
export const safeMimeType = (mimeType: string | null | undefined) =>
  mimeType && MIME_TYPE_RE.test(mimeType) ? mimeType : "application/octet-stream";
