import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayNumber, monthName, weekdayName, weekLabel } from "./booking-days";

test("semaine : le mois du départ n'est écrit que s'il change", () => {
  assert.equal(weekLabel("2026-12-24", "2026-12-30"), "Du 24 au 30 décembre 2026");
  assert.equal(weekLabel("2026-12-28", "2027-01-03"), "Du 28 décembre au 3 janvier 2027");
  assert.equal(weekLabel("2027-01-01", "2027-01-07"), "Du 1er au 7 janvier 2027");
  assert.equal(weekLabel("2026-12-26", "2027-01-01"), "Du 26 décembre au 1er janvier 2027");
});

test("un jour garde sa date, changement d'heure et de mois compris", () => {
  assert.equal(addDays("2027-03-27", 7), "2027-04-03");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.deepEqual([weekdayName("2027-01-06"), dayNumber("2027-01-06"), monthName("2027-01-06")], ["mercredi", 6, "janvier"]);
});
