/** Enregistre un contenu sur l'appareil de la praticienne. */
export function triggerDownload(filename: string, content: Blob | string, type = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(typeof content === "string" ? new Blob([content], { type }) : content);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a); // Firefox ignore le clic sur un lien hors de la page
  a.click();
  a.remove();
  // Libéré tout de suite, le téléchargement échoue sur iPhone et sur les gros fichiers.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
