/** Extraction de texte des supports de cours. unpdf est ESM-only → import() dynamique. */
/** Texte d'un fichier : UTF-8, sinon l'encodage des vieux fichiers Windows, qui perdait ses accents. */
export function decodeText(buffer: Buffer): string {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

export async function extractText(buffer: Buffer, mimeType: string | null, filename: string): Promise<string> {
  const isPdf = (mimeType && mimeType.includes("pdf")) || filename.toLowerCase().endsWith(".pdf");
  if (!isPdf) return decodeText(buffer); // .txt / .md
  const { getDocumentProxy, extractText: extractPdf } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text } = await extractPdf(pdf, { mergePages: true });
  const out = (text || "").trim();
  if (!out) throw new Error("PDF sans texte extractible (scanné ?)");
  return out;
}
