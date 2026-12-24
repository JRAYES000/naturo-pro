// Fichier agenda : une mise à jour remplace l'événement, une annulation le retire.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIcsForAppointment } from "./ics";
import { appointmentIcs } from "./routes/helpers/email-sending";

const base = {
  uid: "7@app", startMs: Date.UTC(2026, 11, 30, 13, 30), durationMin: 90, summary: "Bilan", description: "Un\nDeux",
  organizerName: 'Cabinet "Lilas", Lyon', organizerEmail: "m@ex.fr", attendeeName: "Léa: M", attendeeEmail: "lea@ex.fr",
};

test("fichier agenda : heure UTC, noms entre guillemets, demande puis annulation", () => {
  const ics = buildIcsForAppointment(base).replace(/\r\n /g, "");
  assert.match(ics, /METHOD:REQUEST/);
  assert.match(ics, /DTSTART:20261230T133000Z\r\nDTEND:20261230T150000Z/);
  assert.match(ics, /ORGANIZER;CN="Cabinet  Lilas , Lyon":mailto:m@ex\.fr/);
  assert.match(ics, /ATTENDEE;CN="Léa: M"/);
  const annule = buildIcsForAppointment({ ...base, cancelled: true, sequence: 12.7 });
  assert.match(annule, /METHOD:CANCEL/);
  assert.match(annule, /STATUS:CANCELLED/);
  assert.match(annule, /SEQUENCE:12\r\n/);
});

test("même identifiant et numéro croissant d'un envoi à l'autre, durée réelle", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const appt = { id: 7, startAt: 1_800_100_000_000, endAt: 1_800_100_000_000 + 90 * 60_000, createdAt: 1_799_999_000_000, location: "visio", googleMeetLink: "https://meet.google.com/abc" };
  const lire = (ics: string) => ({ uid: /UID:(.+)\r/.exec(ics)![1], seq: Number(/SEQUENCE:(\d+)/.exec(ics)![1]), ics: ics.replace(/\r\n /g, "") });
  const un = lire(appointmentIcs({ name: "Marie", email: "m@ex.fr" }, appt, { name: "Bilan", durationMinutes: 60 }));
  t.mock.timers.tick(5000);
  const deux = lire(appointmentIcs({ name: "Marie", email: "m@ex.fr" }, appt, null, { cancelled: true }));
  assert.equal(un.uid, deux.uid);
  assert.ok(deux.seq > un.seq);
  assert.match(un.ics, /LOCATION:https:\/\/meet\.google\.com\/abc/);
  const minutes = (s: string) => Date.parse(s.replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/, "$1-$2-$3T$4:$5:$6Z")) / 60_000;
  assert.equal(minutes(/DTEND:(\w+)/.exec(un.ics)![1]) - minutes(/DTSTART:(\w+)/.exec(un.ics)![1]), 90);
});
