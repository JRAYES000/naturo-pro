/** Texte brut à partir d'un texte Markdown : réseaux sociaux, visuels, presse-papiers. */
export function stripMarkdown(s: string): string {
  return (s || "")
    .replace(/\r\n/g, "\n")
    .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, (_m, label: string, url: string) => (label === url ? url : `${label} : ${url}`))
    .replace(/\*\*(.*?)\*\*/g, "$1")      // **gras**
    .replace(/__(.*?)__/g, "$1")          // __gras__
    .replace(/~~(.*?)~~/g, "$1")          // ~~barré~~
    .replace(/`([^`\n]*)`/g, "$1")        // `code`
    .replace(/\*(?=\S)(.*?\S)\*/g, "$1")  // *italique*, pas une puce « * »
    .replace(/(^|\s)_(.+?)_(?=\s|$)/g, "$1$2") // _italique_ (pas les snake_case)
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")  // # titres, pas les #hashtags
    .replace(/^[ \t]*(?:-{3,}|\*{3,})[ \t]*$/gm, "") // filets de séparation
    .replace(/^[ \t]*\|[ \t:|-]*-[ \t:|-]*\|[ \t]*(?:\n|$)/gm, "") // filet d'un tableau
    .replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_m, cells: string) => cells.split("|").map((c) => c.trim()).filter(Boolean).join(" · "))
    .replace(/[*_`]{2,}/g, "")            // marqueurs restés seuls
    .trim();
}
