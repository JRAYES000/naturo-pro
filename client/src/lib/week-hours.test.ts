import test from "node:test";
import assert from "node:assert/strict";
import { longestSlotMinutes, sameWeek, STANDARD_WEEK, weekErrors } from "./week-hours";

const slot = (dayOfWeek: number, startTime: string, endTime: string) => ({ dayOfWeek, startTime, endTime });

test("sameWeek ignore l'ordre des plages", () => {
  assert.ok(sameWeek(STANDARD_WEEK, [...STANDARD_WEEK].reverse()));
  assert.ok(!sameWeek([], [slot(1, "09:00", "12:00")]));
});

test("weekErrors : heure vide, fin avant début, chevauchement", () => {
  const errors = weekErrors([slot(1, "", "12:00"), slot(1, "09:00", "12:00"), slot(2, "14:00", "13:00"), slot(3, "09:00", "12:00"), slot(3, "11:00", "14:00")]);
  assert.match(errors.get(0)!, /heure de début/);
  assert.equal(errors.get(1), undefined, "une heure vide ne crée pas de faux chevauchement");
  assert.match(errors.get(2)!, /après/);
  assert.match(errors.get(3)!, /chevauche/);
  assert.match(errors.get(4)!, /chevauche/);
});

test("weekErrors : deux plages qui se touchent sont valables", () => {
  assert.equal(weekErrors([slot(1, "09:00", "12:00"), slot(1, "12:00", "14:00")]).size, 0);
});

test("longestSlotMinutes", () => {
  assert.equal(longestSlotMinutes(STANDARD_WEEK), 240);
  assert.equal(longestSlotMinutes([]), 0);
});
