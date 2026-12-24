/**
 * Texte tel que les polices incorporées aux PDF savent l'écrire (server/einvoicing/fonts.ts : latin
 * courant et flèches). Un signe absent sortait en caractère illisible, jusque dans une consigne
 * chiffrée : il est remplacé par un équivalent, sinon retiré.
 */
const SUPPORTED = /[\n\u0020-\u007e\u00a0-\u00ff\u0152\u0153\u0178\u2009\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u202f\u20ac\u2122\u2190-\u2193]/;

const EQUIVALENTS: Record<string, string> = {
  "≥": ">=", "≤": "<=", "≠": "différent de", "≈": "environ", "−": "-", "‑": "-", "‐": "-", "‒": "-", "\t": " ",
  "✓": "•", "✔": "•", "☑": "•", "✅": "•", "◦": "•", "▪": "•", "●": "•", "■": "•", "‣": "•", "∙": "•", "·": "·",
  "⇒": "→", "➔": "→", "➜": "→", "➡": "→", "⟶": "→", "′": "'", "″": '"', "Ł": "L", "ł": "l", "Đ": "D", "đ": "d",
};

export function pdfText(text: string): string {
  const out = Array.from(text.normalize("NFC"), (ch) => {
    if (SUPPORTED.test(ch)) return ch;
    if (EQUIVALENTS[ch] !== undefined) return EQUIVALENTS[ch];
    // « ₂ » → « 2 », « č » → « c » ; un émoji n'a pas d'équivalent.
    const plain = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    return Array.from(plain).every((c) => SUPPORTED.test(c)) ? plain : "";
  }).join("");
  return out.replace(/ {2,}/g, " ").replace(/^ +| +$/gm, "");
}
