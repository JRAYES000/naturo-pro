// Google Calendar wrapper — full implementation with calendar event push/update/delete.
// Gracefully no-ops when credentials are missing.
import crypto from "crypto";
import { createRequire } from "node:module";
// Compat dual ESM/CJS : tsx (dev) utilise import.meta.url ; esbuild bundle en CJS
// où import.meta vaut {} → fallback sur __filename (natif CJS).
const require = createRequire(import.meta.url || __filename);

// Le paquet entier charge toutes les API de Google : 100 Mo et plusieurs secondes au démarrage.
let google: any = null;
try { google = require("googleapis/build/src/apis/calendar"); } catch {}
import { APP_TZ, zonedTimeToUtc } from "./timezone";

/**
 * Secret HMAC de signature du `state` OAuth. Le state porte le userId à travers le
 * redirect Google : s'il est forgeable, n'importe qui peut rattacher SON agenda
 * Google au compte d'un autre praticien.
 *
 * Le repli ci-dessous est publié dans le dépôt (public) — donc réservé au dev. En
 * production on refuse de signer plutôt que de signer avec un secret connu de tous :
 * la connexion Google échoue bruyamment et le reste de l'app continue de tourner
 * (préféré à un crash au boot sur une app déjà en ligne).
 *
 * ⚠️ SESSION_SECRET n'a aucun autre consommateur dans le code — les sessions sont des
 * tokens aléatoires stockés en base, pas des cookies signés. Son absence en production
 * passait donc totalement inaperçue : tout fonctionnait, avec un secret public.
 */
const DEV_STATE_SECRET = "naturo-pro-dev-secret";

function stateSecret(): string | null {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  return process.env.NODE_ENV === "production" ? null : DEV_STATE_SECRET;
}

if (process.env.NODE_ENV === "production" && !process.env.SESSION_SECRET) {
  console.error(
    "[google] SESSION_SECRET absent : connexion Google Calendar DÉSACTIVÉE " +
      "(refus de signer le state OAuth avec le secret de dev, public dans le dépôt). " +
      "Définissez SESSION_SECRET dans .env — openssl rand -hex 32",
  );
}

export type GoogleTokens = {
  access_token?: string | null;
  refresh_token?: string | null;
  scope?: string | null;
  token_type?: string | null;
  expiry_date?: number | null;
  id_token?: string | null;
  // Posé quand Google refuse le jeton (invalid_grant) : seule une reconnexion le remplace.
  revoked_at?: number | null;
};

/** Google a révoqué ou laissé expirer l'accès : réessayer ne sert à rien. */
export function estAccesRefuse(e: any): boolean {
  return /invalid_grant/.test(`${e?.message || ""} ${e?.response?.data?.error || ""}`);
}

/** Jeton stocké utilisable, ou `null` (absent, illisible, refusé par Google). */
export function jetonGoogleActif(brut: string | null | undefined): GoogleTokens | null {
  if (!brut) return null;
  try {
    const t = JSON.parse(brut) as GoogleTokens;
    return t.revoked_at ? null : t;
  } catch {
    return null;
  }
}

export function isGoogleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && google);
}

function defaultRedirectUri() {
  return process.env.GOOGLE_REDIRECT_URI || "http://localhost:5000/api/auth/google/callback";
}

export function getOAuth2Client(redirectUri?: string) {
  if (!isGoogleConfigured()) return null;
  const client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri || defaultRedirectUri()
  );
  // Accès retiré avant l'expiration du jeton : Google répond 401, pas invalid_grant. C'est le
  // renouvellement du jeton qui dit si l'accès est perdu.
  client.forceRefreshOnFailure = true;
  return client;
}

// --- State signing (CSRF + carries userId across redirect) ---
/** Signe le state OAuth. `null` si aucun secret utilisable (cf. stateSecret). */
export function signState(payload: Record<string, any>): string | null {
  const secret = stateSecret();
  if (!secret) return null;
  const json = JSON.stringify({ ...payload, ts: Date.now() });
  const b64 = Buffer.from(json).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(b64).digest("base64url");
  return `${b64}.${sig}`;
}

export function verifyState(state: string, maxAgeMs = 10 * 60 * 1000): Record<string, any> | null {
  const secret = stateSecret();
  if (!secret) return null;
  if (!state || typeof state !== "string") return null;
  const [b64, sig] = state.split(".");
  if (!b64 || !sig) return null;
  const expected = crypto.createHmac("sha256", secret).update(b64).digest("base64url");
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (typeof payload.ts !== "number" || Date.now() - payload.ts > maxAgeMs) return null;
    return payload;
  } catch {
    return null;
  }
}

// --- Auth URL with embedded state ---
export function getAuthUrl(state: string, scope: string[] = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/calendar.events",
]) {
  const oauth2 = getOAuth2Client();
  if (!oauth2) return null;
  return oauth2.generateAuthUrl({
    access_type: "offline",
    scope,
    prompt: "consent", // force refresh_token issuance every time
    state,
  });
}

// --- Token exchange ---
export async function getTokensFromCode(code: string): Promise<GoogleTokens | null> {
  const oauth2 = getOAuth2Client();
  if (!oauth2) return null;
  const { tokens } = await oauth2.getToken(code);
  return tokens as GoogleTokens;
}

// Decode (without verifying signature — Google issued it on our request) the id_token to extract email.
export function decodeIdTokenEmail(id_token?: string | null): string | null {
  if (!id_token) return null;
  const parts = id_token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload.email || null;
  } catch {
    return null;
  }
}

// --- Authenticated client from stored tokens, with auto-refresh hook ---
export function clientFromTokens(tokens: GoogleTokens, onRefresh?: (t: GoogleTokens) => void) {
  const oauth2 = getOAuth2Client();
  if (!oauth2) return null;
  oauth2.setCredentials(tokens);
  if (onRefresh) {
    oauth2.on("tokens", (newTokens: GoogleTokens) => {
      // Google returns refresh_token only on first consent; keep the old one if missing.
      const merged: GoogleTokens = {
        ...tokens,
        ...newTokens,
        refresh_token: newTokens.refresh_token || tokens.refresh_token,
      };
      onRefresh(merged);
    });
  }
  return oauth2;
}

// --- Calendar operations ---
// Description Naturo Pro markers — let us recognize our own events on import side
// and update them in place rather than duplicating.
export const NATURO_DESC_MARKER = "\n\n— Créé par Naturo Pro";

export type CalendarEventInput = {
  summary: string;
  description?: string;
  location?: string | null;
  startAt: number; // ms epoch
  endAt: number;   // ms epoch
  attendeeEmail?: string | null;
  timeZone?: string; // défaut : APP_TZ
};

/** Ce que l'application tient à jour ; invitée et rappels sont traités à part (cf. updateEventInCalendar). */
function buildEventBody(ev: CalendarEventInput, addMeet = false) {
  const tz = ev.timeZone || APP_TZ;
  // Make sure every Naturo-created event carries the marker (idempotent)
  let description = ev.description || "";
  if (!description.includes(NATURO_DESC_MARKER)) description += NATURO_DESC_MARKER;
  const body: any = {
    summary: ev.summary,
    description,
    location: ev.location || null,
    start: { dateTime: new Date(ev.startAt).toISOString(), timeZone: tz },
    end: { dateTime: new Date(ev.endAt).toISOString(), timeZone: tz },
  };
  // Visio : demande à Google de générer automatiquement un lien Google Meet.
  // Google ignore une demande dont l'identifiant a déjà servi : deux visios sur le même créneau
  // se partageaient le lien, ou la seconde n'en recevait pas.
  if (addMeet) {
    body.conferenceData = {
      createRequest: {
        requestId: `naturo-${crypto.randomBytes(12).toString("hex")}`,
        conferenceSolutionKey: { type: "hangoutsMeet" },
      },
    };
  }
  return body;
}

/** Extrait l'URL Google Meet d'un événement renvoyé par l'API Calendar. */
function extractMeetLink(data: any): string | null {
  if (!data) return null;
  if (typeof data.hangoutLink === "string" && data.hangoutLink) return data.hangoutLink;
  const entry = data.conferenceData?.entryPoints?.find(
    (e: any) => e.entryPointType === "video" && e.uri,
  );
  return entry?.uri || null;
}

// --- Helper: format a rich event description from RDV data ---
export type RdvDescriptionData = {
  practitionerName?: string | null;
  categoryName?: string | null;
  durationMinutes?: number | null;
  priceCents?: number | null;
  clientFullName?: string | null;
  clientEmail?: string | null;
  clientPhone?: string | null;
  location?: string | null;
};

function formatPrice(cents?: number | null): string {
  if (!cents || cents <= 0) return "—";
  return (cents / 100).toFixed(2).replace(".", ",") + " €";
}

/**
 * La cliente est invitée à l'événement : elle lit cette description dans son propre agenda.
 * N'y mettre que ce qu'elle sait déjà — ni note, ni état du paiement, ni lien vers sa fiche.
 */
export function formatRdvDescription(d: RdvDescriptionData): string {
  const lines: string[] = [];
  if (d.categoryName)   lines.push(`Prestation : ${d.categoryName}`);
  if (d.durationMinutes) lines.push(`Durée : ${d.durationMinutes} min`);
  if (d.priceCents)     lines.push(`Tarif : ${formatPrice(d.priceCents)}`);
  if (d.clientFullName) lines.push(`Client : ${d.clientFullName}`);
  if (d.clientEmail)    lines.push(`Email : ${d.clientEmail}`);
  if (d.clientPhone)    lines.push(`Téléphone : ${d.clientPhone}`);
  if (d.location)       lines.push(`Lieu : ${d.location}`);
  return lines.join("\n");
}

// --- Sanitize Google Calendar description (HTML/RTF/boilerplate -> clean text) ---
// Google Calendar accepts arbitrary HTML in event descriptions (Gmail/Outlook auto-create
// events with rich Word/Outlook HTML). We strip tags, decode entities, collapse whitespace,
// drop Google Calendar boilerplate, and cap length so notesBefore stays human-readable.
const GCAL_BOILERPLATE_PATTERNS: RegExp[] = [
  /To see detailed information for automatically created events[\s\S]*$/i,
  /Pour afficher des informations détaillées[\s\S]*$/i,
  /Para ver información detallada[\s\S]*$/i,
  /This event was created from an email[\s\S]*$/i,
  /Cet événement a été créé à partir d['’]un (?:e-?mail|message)[\s\S]*$/i,
];

export function sanitizeDescription(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = String(input);

  // If it looks like HTML, strip it.
  const looksHtml = /<[a-z!\/][\s\S]*?>/i.test(s) || /&[a-z#0-9]+;/i.test(s);
  if (looksHtml) {
    // Remove style/script blocks entirely
    s = s.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "");
    // Convert <br> and block-closing tags to newlines
    s = s.replace(/<br\s*\/?>/gi, "\n");
    s = s.replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");
    s = s.replace(/<li[^>]*>/gi, "• ");
    // Convert <a href="URL">label</a> → "label (URL)" if URL adds info
    s = s.replace(
      /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, label: string) => {
        const text = label.replace(/<[^>]+>/g, "").trim();
        if (!text) return href;
        if (text === href || text.includes(href) || href.includes(text)) return text;
        return `${text} (${href})`;
      },
    );
    // Drop all remaining tags (including unclosed/truncated ones from Google Calendar)
    s = s.replace(/<[^>]+>/g, "");
    // Defensive: strip any leftover '<tag…' fragments that lack a closing '>' (truncated HTML)
    s = s.replace(/<\/?[a-z][^<]*$/gi, "");
    // Decode the most common HTML entities
    s = s
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&hellip;/gi, "…")
      .replace(/&[a-z]+;/gi, " ")
      .replace(/&#(\d+);/g, (_m, n: string) => {
        const code = parseInt(n, 10);
        return Number.isFinite(code) ? String.fromCharCode(code) : "";
      });
  }

  // Drop Google Calendar boilerplate
  for (const re of GCAL_BOILERPLATE_PATTERNS) s = s.replace(re, "");

  // Strip the Naturo marker if it leaked in
  s = s.replace(/—\s*Créé par Naturo Pro\s*$/i, "");

  // Collapse whitespace: trim each line, drop empty repeats
  s = s
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l, i, arr) => l.length > 0 || (arr[i - 1] && arr[i - 1].length > 0))
    .join("\n")
    .trim();

  if (!s) return null;
  // Hard cap to keep notesBefore reasonable (DB column allows much more)
  if (s.length > 2000) s = s.slice(0, 2000) + "…";
  return s;
}

// --- List events in a window (used for inbound sync from Google) ---
export type GoogleEventLite = {
  id: string;
  summary: string;
  description?: string | null;
  location?: string | null;
  startAt: number; // ms epoch
  endAt: number;   // ms epoch
  attendees?: { email?: string | null; displayName?: string | null }[];
  status?: string | null; // confirmed | tentative | cancelled
  isAllDay: boolean;
  /** Voir laisseLibre. */
  leavesFree?: boolean;
  isCreatedByNaturo: boolean;
  updatedAtMs: number;
};

/** Anniversaire, lieu de travail, invitation refusée : importé, il fermait sa journée à la réservation en ligne. */
export function horsAgenda(e: any): boolean {
  return e.eventType === "birthday" || e.eventType === "workingLocation"
    || !!e.attendees?.some((a: any) => a.self && a.responseStatus === "declined");
}

/**
 * Événement à heure fixe marqué « Disponible » : il ne bloque pas le créneau. Une journée entière, si :
 * Google la marque ainsi d'office, et des congés notés sans toucher au réglage ne fermeraient plus rien.
 */
export function laisseLibre(e: any): boolean {
  return e.transparency === "transparent" && !!e.start?.dateTime;
}

/** Borne d'un événement. Une journée entière n'a pas d'heure : elle va de minuit à minuit au cabinet. */
export function instantGoogle(borne: { date?: string | null; dateTime?: string | null } | null | undefined): number | null {
  if (borne?.dateTime) return new Date(borne.dateTime).getTime();
  if (!borne?.date) return null;
  const [y, m, d] = borne.date.split("-").map(Number);
  return zonedTimeToUtc(y, m, d, 0, 0);
}

export async function listEventsFromCalendar(
  tokens: GoogleTokens,
  rangeStartMs: number,
  rangeEndMs: number,
  onRefresh?: (t: GoogleTokens) => void,
  maxResults = 250,
): Promise<GoogleEventLite[] | null> {
  if (!isGoogleConfigured()) return null;
  const auth = clientFromTokens(tokens, onRefresh);
  if (!auth) return null;
  const calendar = google.calendar({ version: "v3", auth });
  const out: GoogleEventLite[] = [];
  let pageToken: string | undefined = undefined;
  try {
    do {
      const res: any = await calendar.events.list({
        calendarId: "primary",
        timeMin: new Date(rangeStartMs).toISOString(),
        timeMax: new Date(rangeEndMs).toISOString(),
        singleEvents: true,
        orderBy: "startTime",
        maxResults: Math.min(250, maxResults - out.length),
        showDeleted: false,
        pageToken,
      });
      for (const e of res.data?.items || []) {
        if (!e.id || horsAgenda(e)) continue;
        const startAt = instantGoogle(e.start);
        const endAt = instantGoogle(e.end);
        if (startAt === null || endAt === null) continue;
        out.push({
          id: e.id,
          summary: e.summary || "(sans titre)",
          description: sanitizeDescription(e.description),
          location: e.location || null,
          startAt,
          endAt,
          attendees: (e.attendees || []).map((a: any) => ({
            email: a.email || null,
            displayName: a.displayName || null,
          })),
          status: e.status || null,
          isAllDay: !e.start?.dateTime,
          leavesFree: laisseLibre(e),
          isCreatedByNaturo: !!(e.description && e.description.includes(NATURO_DESC_MARKER)),
          updatedAtMs: e.updated ? new Date(e.updated).getTime() : Date.now(),
        });
        if (out.length >= maxResults) break;
      }
      pageToken = res.data?.nextPageToken;
    } while (pageToken && out.length < maxResults);
  } catch (e: any) {
    if (estAccesRefuse(e)) throw e; // l'appelant marque le jeton
    console.error("[google] list events failed:", e?.message || e);
    return null;
  }
  return out;
}

export type PushEventResult = { eventId: string | null; meetLink: string | null };

export async function pushEventToCalendar(
  tokens: GoogleTokens,
  ev: CalendarEventInput,
  onRefresh?: (t: GoogleTokens) => void,
  addMeet = false,
): Promise<PushEventResult> {
  if (!isGoogleConfigured()) return { eventId: null, meetLink: null };
  const auth = clientFromTokens(tokens, onRefresh);
  if (!auth) return { eventId: null, meetLink: null };
  const calendar = google.calendar({ version: "v3", auth });
  try {
    const res = await calendar.events.insert({
      calendarId: "primary",
      conferenceDataVersion: addMeet ? 1 : 0,
      sendUpdates: "none", // la cliente reçoit déjà la confirmation du cabinet
      requestBody: {
        ...buildEventBody(ev, addMeet),
        attendees: ev.attendeeEmail ? [{ email: ev.attendeeEmail }] : undefined,
        reminders: { useDefault: true },
      },
    });
    return { eventId: res.data?.id || null, meetLink: extractMeetLink(res.data) };
  } catch (e: any) {
    if (estAccesRefuse(e)) throw e; // l'appelant marque le jeton
    console.error("[google] insert event failed:", e?.message || e);
    return { eventId: null, meetLink: null };
  }
}

export type UpdateEventResult = { ok: boolean; meetLink: string | null; notFound?: boolean };

/** L'événement n'existe plus : effacé dans Google, ou resté dans l'agenda d'un autre compte. */
const estIntrouvable = (e: any) => [404, 410].includes(Number(e?.response?.status || e?.code));

/**
 * Modifie seulement ce que l'application connaît : couleur, rappels et réponse de l'invitée,
 * réglés à la main dans Google, restent en place.
 */
export async function updateEventInCalendar(
  tokens: GoogleTokens,
  eventId: string,
  ev: CalendarEventInput,
  onRefresh?: (t: GoogleTokens) => void,
  addMeet = false,
): Promise<UpdateEventResult> {
  if (!isGoogleConfigured()) return { ok: false, meetLink: null };
  const auth = clientFromTokens(tokens, onRefresh);
  if (!auth) return { ok: false, meetLink: null };
  const calendar = google.calendar({ version: "v3", auth });
  try {
    // Sans conferenceDataVersion=1, un éventuel lien Meet déjà présent est préservé
    // (Google ignore conferenceData dans la requête). On ne met 1 que pour EN AJOUTER un.
    const res = await calendar.events.patch({
      calendarId: "primary",
      eventId,
      conferenceDataVersion: addMeet ? 1 : 0,
      sendUpdates: "none",
      requestBody: buildEventBody(ev, addMeet),
    });
    // Renvoyer l'invitée à chaque fois effacerait sa réponse : seulement si l'adresse a changé.
    const voulue = ev.attendeeEmail?.toLowerCase() || null;
    const invites: string[] = (res.data?.attendees || []).map((a: any) => String(a.email || "").toLowerCase());
    if (voulue ? !invites.includes(voulue) : invites.length > 0) {
      await calendar.events.patch({
        calendarId: "primary",
        eventId,
        sendUpdates: "none",
        requestBody: { attendees: voulue ? [{ email: voulue }] : [] },
      });
    }
    return { ok: true, meetLink: extractMeetLink(res.data) };
  } catch (e: any) {
    if (estAccesRefuse(e)) throw e;
    if (estIntrouvable(e)) return { ok: false, meetLink: null, notFound: true };
    console.error("[google] update event failed:", e?.message || e);
    return { ok: false, meetLink: null };
  }
}

export async function deleteEventFromCalendar(
  tokens: GoogleTokens,
  eventId: string,
  onRefresh?: (t: GoogleTokens) => void
): Promise<boolean> {
  if (!isGoogleConfigured()) return false;
  const auth = clientFromTokens(tokens, onRefresh);
  if (!auth) return false;
  const calendar = google.calendar({ version: "v3", auth });
  try {
    await calendar.events.delete({ calendarId: "primary", eventId, sendUpdates: "none" });
    return true;
  } catch (e: any) {
    if (estAccesRefuse(e)) throw e;
    if (estIntrouvable(e)) return true;
    console.error("[google] delete event failed:", e?.message || e);
    return false;
  }
}

/** Retire à l'application l'accès au compte Google. Best effort : un échec n'empêche pas de se déconnecter. */
export async function revoquerAcces(tokens: GoogleTokens): Promise<void> {
  const jeton = tokens.refresh_token || tokens.access_token;
  if (!isGoogleConfigured() || !jeton) return;
  try {
    await getOAuth2Client()!.revokeToken(jeton);
  } catch (e: any) {
    console.warn("[google] révocation impossible :", e?.message || e);
  }
}
