/** Lecture d'un fichier choisi par la praticienne. */

/** Contenu en base64, sans le préfixe « data: ». */
export function readAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Ce fichier ne peut pas être lu."));
    reader.readAsDataURL(file);
  });
}

/**
 * Texte d'un fichier, accents compris : Excel en français enregistre ses CSV en Windows-1252, pas
 * en UTF-8. Un classeur Excel n'est pas du texte : il est refusé avec la marche à suivre.
 */
export function decodeTextFile(bytes: Uint8Array): string {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    throw new Error("C'est un classeur Excel. Ouvrez-le, puis « Enregistrer sous » au format CSV, et importez ce nouveau fichier.");
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
