import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeTextFile } from "./read-file";

test("un CSV d'Excel garde ses accents, quel que soit son encodage", () => {
  const csv = "Prénom;Nom\nHélène;Dupré";
  assert.equal(decodeTextFile(new TextEncoder().encode(csv)), csv);
  assert.equal(decodeTextFile(new TextEncoder().encode("\ufeff" + csv)), csv);
  assert.equal(decodeTextFile(Uint8Array.from(csv, (c) => c.charCodeAt(0))), csv, "Windows-1252");
  const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...Array.from(csv, (c) => c.charCodeAt(0))]).buffer);
  assert.equal(decodeTextFile(utf16), csv);
});

test("un classeur Excel est refusé avec la marche à suivre", () => {
  assert.throws(() => decodeTextFile(new Uint8Array([0x50, 0x4b, 3, 4])), /Enregistrer sous/);
});
