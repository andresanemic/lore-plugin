// Ningún archivo de prosa de las skills pesa más que en la v2.6.1 (fila H4-13). El conjunto lo mide `peso-criterio-2.5.test.mjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bytesDe, prosaDeSkills } from "./prosa-de-skills.mjs";

const techo = JSON.parse(readFileSync(new URL("./techo-por-skill-2.6.2.json", import.meta.url), "utf8")).archivos;

test("ningún archivo de prosa de skills pesa más que su techo, y ninguno queda sin techo", () => {
  assert.deepEqual(prosaDeSkills(), Object.keys(techo).sort());
  const pasados = Object.entries(techo).filter(([rel, bytes]) => bytesDe(rel) > bytes).map(([rel, bytes]) => `${rel}: ${bytesDe(rel)} > ${bytes}`);
  assert.deepEqual(pasados, []);
  assert.equal(techo["skills/vespi/SKILL.md"], 16621);
});

test("skills/vespi/method.md conserva su huella", () => {
  const huella = createHash("sha256").update(readFileSync(new URL("../skills/vespi/method.md", import.meta.url))).digest("hex");
  assert.equal(huella, "6818646d6d89502ad099f8bc022b6da4f46c981c78a12ead1e9a417b2de7ba3f");
});
