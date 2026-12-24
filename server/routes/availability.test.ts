/**
 * Tests unitaires — validation serveur des disponibilités (Lot 5, QC Disponibilité).
 * Runner : node:test, lancé via `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateWeeklySlots } from "./availability";
import { isDateBlocked } from "./public";

test("validateWeeklySlots — plage inversée refusée", () => {
  const err = validateWeeklySlots([{ dayOfWeek: 1, startTime: "18:00", endTime: "09:00" }]);
  assert.ok(err && /fin/.test(err));
});

test("validateWeeklySlots — chevauchement le même jour refusé", () => {
  const err = validateWeeklySlots([
    { dayOfWeek: 2, startTime: "09:00", endTime: "12:00" },
    { dayOfWeek: 2, startTime: "10:00", endTime: "14:00" },
  ]);
  assert.ok(err && /chevauchent/.test(err));
});

test("validateWeeklySlots — planning valide accepté (jours différents, plages jointives)", () => {
  assert.equal(validateWeeklySlots([
    { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" },
    { dayOfWeek: 1, startTime: "12:00", endTime: "18:00" },
    { dayOfWeek: 2, startTime: "09:00", endTime: "12:00" },
  ]), null);
});

test("isDateBlocked — bornes incluses, hors période libre", () => {
  const blocked = [{ startDate: "2026-08-10", endDate: "2026-08-17" }];
  assert.equal(isDateBlocked("2026-08-10", blocked), true);
  assert.equal(isDateBlocked("2026-08-17", blocked), true);
  assert.equal(isDateBlocked("2026-08-18", blocked), false);
  assert.equal(isDateBlocked("2026-08-09", blocked), false);
});
