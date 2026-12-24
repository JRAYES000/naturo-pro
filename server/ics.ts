// ─────────────────────────────────────────────────────────────────────────────
// server/ics.ts — Générateur de fichier iCalendar (RFC 5545)
// Phase 3.5-A — Confirmation email avec pièce jointe .ics
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Formate un timestamp ms epoch en date ICS UTC : YYYYMMDDTHHmmSSZ
 */
function toIcsDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return (
    `${d.getUTCFullYear()}` +
    `${pad(d.getUTCMonth() + 1)}` +
    `${pad(d.getUTCDate())}` +
    `T` +
    `${pad(d.getUTCHours())}` +
    `${pad(d.getUTCMinutes())}` +
    `${pad(d.getUTCSeconds())}` +
    `Z`
  );
}

/**
 * Échappe le texte pour les propriétés ICS selon RFC 5545 §3.3.11.
 * Remplace backslash, virgule, point-virgule, et retours à la ligne.
 */
function escapeIcsText(s: string | null | undefined): string {
  if (!s) return "";
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/**
 * Plie les lignes ICS à 75 octets maximum (RFC 5545 §3.1).
 * Les lignes de continuation commencent par un espace.
 */
function foldIcsLine(line: string): string {
  // RFC 5545: fold at 75 chars (not bytes, but we keep it simple for ASCII-dominant content)
  if (line.length <= 75) return line;
  const chunks: string[] = [];
  chunks.push(line.slice(0, 75));
  let pos = 75;
  while (pos < line.length) {
    chunks.push(" " + line.slice(pos, pos + 74));
    pos += 74;
  }
  return chunks.join("\r\n");
}

/** Nom d'un participant, entre guillemets : une virgule ou un deux-points y couperait la ligne. */
function quotedName(s: string): string {
  return `"${s.replace(/["\r\n]/g, " ").trim()}"`;
}

export interface IcsOptions {
  /** Le même toute la vie du rendez-vous : c'est lui qui remplace l'événement au lieu d'en ajouter un. */
  uid: string;
  /** Croissant à chaque envoi, sinon la messagerie garde l'ancienne version. */
  sequence?: number;
  /** Retire le rendez-vous de l'agenda de la cliente. */
  cancelled?: boolean;
  startMs: number;
  durationMin: number;
  summary: string;
  description: string;
  location?: string | null;
  organizerName: string;
  organizerEmail: string;
  attendeeName: string;
  attendeeEmail: string;
}

/** Contenu du fichier .ics d'un rendez-vous (RFC 5545). */
export function buildIcsForAppointment(opts: IcsOptions): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Naturo Pro//Booking//FR",
    `METHOD:${opts.cancelled ? "CANCEL" : "REQUEST"}`,
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(opts.uid)}`,
    `SEQUENCE:${Math.max(0, Math.floor(opts.sequence ?? 0))}`,
    `DTSTAMP:${toIcsDateTime(Date.now())}`,
    `DTSTART:${toIcsDateTime(opts.startMs)}`,
    `DTEND:${toIcsDateTime(opts.startMs + opts.durationMin * 60 * 1000)}`,
    `SUMMARY:${escapeIcsText(opts.summary)}`,
    `DESCRIPTION:${escapeIcsText(opts.description)}`,
    ...(opts.location ? [`LOCATION:${escapeIcsText(opts.location)}`] : []),
    `ORGANIZER;CN=${quotedName(opts.organizerName)}:mailto:${opts.organizerEmail}`,
    `ATTENDEE;CN=${quotedName(opts.attendeeName)};RSVP=FALSE:mailto:${opts.attendeeEmail}`,
    `STATUS:${opts.cancelled ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}
