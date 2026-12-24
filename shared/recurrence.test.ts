import { test } from "node:test";
import assert from "node:assert/strict";
import { occurrenceStarts } from "./recurrence";
import { zonedDateKey, zonedTimeKey, zonedTimeToUtc } from "./zoned-time";

const lire = (ms: number) => `${zonedDateKey(ms)} ${zonedTimeKey(ms)}`;

test("une série garde son heure au cabinet à travers les deux changements d'heure", () => {
  assert.deepEqual(occurrenceStarts(zonedTimeToUtc(2027, 3, 24, 14, 30), "weekly", 3).map(lire),
    ["2027-03-24 14:30", "2027-03-31 14:30", "2027-04-07 14:30"]);
  assert.deepEqual(occurrenceStarts(zonedTimeToUtc(2027, 10, 20, 9, 0), "biweekly", 2).map(lire),
    ["2027-10-20 09:00", "2027-11-03 09:00"]);
});

test("chaque mois : le 31 devient le dernier jour des mois plus courts, puis revient au 31", () => {
  assert.deepEqual(occurrenceStarts(zonedTimeToUtc(2027, 1, 31, 10, 0), "monthly", 4).map(lire),
    ["2027-01-31 10:00", "2027-02-28 10:00", "2027-03-31 10:00", "2027-04-30 10:00"]);
  assert.deepEqual(occurrenceStarts(zonedTimeToUtc(2026, 11, 30, 10, 0), "monthly", 4).map(lire),
    ["2026-11-30 10:00", "2026-12-30 10:00", "2027-01-30 10:00", "2027-02-28 10:00"]);
});
