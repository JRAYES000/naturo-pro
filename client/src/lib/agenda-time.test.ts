import { test } from "node:test";
import assert from "node:assert/strict";
import { zonedTimeToUtc } from "@shared/zoned-time";
import { dateKey, dayBounds, firstOpening, fromCalendar, isAllDay, nextQuarter, parseSlot, rangeAround, scrollStart, timeKey, toCalendar } from "./agenda-time";

const paris = (y: number, m: number, d: number, h = 0, mi = 0) => zonedTimeToUtc(y, m, d, h, mi);

/** Rejoue un test dans le fuseau d'un autre navigateur. */
function depuis(tz: string, fn: () => void) {
  const avant = process.env.TZ;
  process.env.TZ = tz;
  try { fn(); } finally { if (avant === undefined) delete process.env.TZ; else process.env.TZ = avant; }
}

test("un rendez-vous s'affiche et se glisse à l'heure de Paris, où que soit la praticienne", () => {
  for (const tz of ["Europe/Paris", "Indian/Reunion", "America/Toronto", "Pacific/Noumea"]) depuis(tz, () => {
    for (const ms of [paris(2027, 1, 14, 9, 30), paris(2027, 7, 14, 18, 0), paris(2027, 3, 29, 8, 0)]) {
      const affiche = toCalendar(ms);
      assert.equal(`${String(affiche.getHours()).padStart(2, "0")}:${String(affiche.getMinutes()).padStart(2, "0")}`, timeKey(ms), tz);
      assert.equal(fromCalendar(affiche), ms, tz);
      // Glissé au lendemain, même heure.
      const glisse = new Date(affiche.getFullYear(), affiche.getMonth(), affiche.getDate() + 1, affiche.getHours(), affiche.getMinutes());
      assert.equal(timeKey(fromCalendar(glisse)), timeKey(ms), tz);
      assert.equal(parseSlot(dateKey(ms), timeKey(ms)), ms, tz);
    }
  });
});

test("une date ou une heure incomplète ne donne pas d'instant", () => {
  assert.equal(parseSlot("", "10:00"), null);
  assert.equal(parseSlot("2027-01-14", ""), null);
});

test("heure proposée : le quart d'heure suivant", () => {
  assert.equal(timeKey(nextQuarter(paris(2027, 1, 14, 13, 47))), "14:00");
  assert.equal(timeKey(nextQuarter(paris(2027, 1, 14, 13, 45))), "13:45");
});

test("les heures affichées s'élargissent aux rendez-vous et aux disponibilités, sans repartir à minuit", () => {
  const h = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const lire = (b: { min: Date; max: Date }) => [h(b.min), h(b.max)];
  assert.deepEqual(lire(dayBounds([], [])), ["7:00", "21:00"]);
  assert.deepEqual(lire(dayBounds([{ dayOfWeek: 1, startTime: "06:30", endTime: "24:00" }], [])), ["6:00", "23:59"]);
  const soir = { startAt: paris(2027, 1, 14, 21, 30), endAt: paris(2027, 1, 14, 22, 15) };
  assert.deepEqual(lire(dayBounds([], [soir])), ["7:00", "23:00"]);
  assert.deepEqual(lire(dayBounds([], [{ startAt: paris(2027, 1, 14, 23, 30), endAt: paris(2027, 1, 15, 0, 30) }])), ["7:00", "23:59"]);
  assert.deepEqual(lire(dayBounds([], [{ ...soir, status: "blocked" }])), ["7:00", "21:00"]);
});

test("première ouverture du jour, vide si fermé", () => {
  const slots = [{ dayOfWeek: 1, startTime: "14:00", endTime: "18:00" }, { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }];
  assert.equal(firstOpening(1, slots), "09:00");
  assert.equal(firstOpening(2, slots), "");
});

test("la grille s'ouvre sur l'heure utile, pas au milieu de la journée", () => {
  const slots = [{ dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }, { dayOfWeek: 2, startTime: "07:00", endTime: "12:00" }];
  const jour = (d: number, h = 0, mi = 0) => new Date(2027, 0, d, h, mi);
  const lire = (from: Date, to: Date, now: Date, events: { start: Date; allDay: boolean }[] = [], min = 7) => {
    const s = scrollStart({ from, to, now, min: new Date(2000, 0, 1, min), slots, events });
    assert.equal(s.toDateString(), from.toDateString());
    return `${s.getHours()}:${String(s.getMinutes()).padStart(2, "0")}`;
  };
  const lundi = [jour(4), jour(4, 23, 59)] as const, semaine = [jour(4), jour(10, 23, 59)] as const;
  assert.equal(lire(...lundi, jour(4, 14, 20)), "13:20", "aujourd'hui : une heure avant maintenant");
  assert.equal(lire(...lundi, jour(4, 6, 30)), "7:00", "jamais avant le haut de la grille");
  assert.equal(lire(...lundi, jour(8, 14)), "9:00", "jour passé : la première ouverture");
  assert.equal(lire(...lundi, jour(1, 14), [{ start: jour(4, 8, 30), allDay: false }, { start: jour(5, 7), allDay: false }]), "8:30", "un rendez-vous avant l'ouverture");
  assert.equal(lire(...semaine, jour(1, 14)), "7:00", "semaine : le jour qui ouvre le plus tôt");
  assert.equal(lire(...semaine, jour(4, 20, 45)), "7:00", "semaine en cours, le soir : les matins suivants restent visibles");
  assert.equal(lire(jour(9), jour(9, 23, 59), jour(1, 14), [{ start: jour(9), allDay: true }]), "7:00", "jour fermé");
  assert.equal(lire(...lundi, jour(1, 14), [], 0), "9:00", "grille qui part de minuit");
});

test("journée entière Google reconnue, période lue autour du mois", () => {
  assert.equal(isAllDay({ source: "google", startAt: paris(2027, 3, 28), endAt: paris(2027, 3, 29) }), true, "jour de 23 h");
  assert.equal(isAllDay({ source: "manual", startAt: paris(2027, 3, 28), endAt: paris(2027, 3, 29) }), false);
  assert.deepEqual(rangeAround(new Date(2027, 0, 14)), { from: paris(2026, 12, 1), to: paris(2027, 4, 1) - 1 });
});
