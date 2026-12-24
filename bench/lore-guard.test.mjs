import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  MATERIAL_GROWTH_BYTES,
  evaluateState,
  formatIntervention,
  jurisdictionBlock,
  structuredWritePaths,
} from "../hooks/lore-guard.mjs";
import { RECEIPT, readReceipt, snapshot, writeReceipt } from "../hooks/lore-state.mjs";
import { localEntryPaths } from "../scripts/installer.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(repo, "scripts", "lore-plugin.mjs");
const digestA = "a".repeat(64);
const digestB = "b".repeat(64);
const state = (alwaysOnBytes, digest = digestB) => ({ digest, fileCount: 1, alwaysOnBytes });
const receipt = (alwaysOnBytes, digest = digestA) => ({ version: 2, digest, alwaysOnBytes });
const roots = [];

function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), "lore-guard-"));
  roots.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

test.after(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

test("clean state has no pending work", () => {
  assert.deepEqual(evaluateState(state(20_000, digestA), receipt(20_000)), {
    pendingLore: false,
    expansion: { before: 20_000, after: 20_000, delta: 0, percent: 0, material: false },
    requiresApproval: false,
  });
});

test("a digest change leaves Lore review pending", () => {
  const result = evaluateState(state(20_000), receipt(20_000));
  assert.equal(result.pendingLore, true);
  assert.equal(result.requiresApproval, false);
});

test("observed legitimate growth stays below the authority boundary", () => {
  for (const delta of [5_438, MATERIAL_GROWTH_BYTES - 1]) {
    assert.equal(evaluateState(state(20_000), receipt(20_000 - delta)).requiresApproval, false);
  }
});

test("8 KiB opens authority and 8 KiB less one does not", () => {
  assert.equal(MATERIAL_GROWTH_BYTES, 8_192);
  assert.equal(evaluateState(state(20_000), receipt(11_808)).requiresApproval, true);
  assert.equal(evaluateState(state(20_000), receipt(11_809)).requiresApproval, false);
});

test("the observed 29,855 to 68,608 expansion is material", () => {
  const result = evaluateState(state(68_608), receipt(29_855));
  assert.deepEqual(result.expansion, {
    before: 29_855,
    after: 68_608,
    delta: 38_753,
    percent: 38_753 / 29_855 * 100,
    material: true,
  });
  assert.equal(result.requiresApproval, true);
});

test("reductions never require authority", () => {
  const result = evaluateState(state(10_000), receipt(20_000));
  assert.equal(result.expansion.delta, -10_000);
  assert.equal(result.expansion.material, false);
  assert.equal(result.requiresApproval, false);
});

test("v1 current and stale receipts never invent expansion", () => {
  const v1 = { version: 1, digest: digestA, alwaysOnBytes: null };
  assert.deepEqual(evaluateState(state(68_608, digestA), v1), {
    pendingLore: false, expansion: null, requiresApproval: false,
  });
  const stale = evaluateState(state(68_608), v1);
  assert.equal(stale.pendingLore, true);
  assert.equal(stale.expansion, null);
  assert.equal(stale.requiresApproval, false);
});

test("both pending conditions produce one plain intervention", () => {
  const message = formatIntervention(evaluateState(state(68_608), receipt(29_855)));
  assert.match(message, /cambios siguen conectados al trabajo que deben guiar/);
  assert.match(message, /si el cambio no es tuyo, no lo registres y díselo a la persona/);
  // Con aprobación pendiente no se manda registrar todavía, ni callarlo: la orden va una vez, al final y sola en su línea.
  assert.doesNotMatch(message, /sin comentarlo/); assert.equal(message.match(/mycelium receipt/g).length, 1); assert.match(message, /Con su sí, se registra con esta orden:\nnode "[^\n]+--accept-always-on\n/);
  assert.match(message, /29,9 KB.*68,6 KB.*38,8 KB.*130%/s);
  assert.match(message, /aprobación/);
  assert.doesNotMatch(message, /save-to-lore|transmute-lore/i);
  assert.doesNotMatch(message, /no le informes|En silencio/i);
  assert.match(message, /mycelium receipt.*--accept-always-on/); assert.match(message, /Registrar es declarar/); assert.match(message, /a la persona/);
  assert.equal(message.split("Mensaje del hook").length - 1, 1);
});

test("el comando que nombra la intervención existe en esta máquina y registra el árbol que dice", () => {
  const dir = tree({ "lore/con espacio.md": "# P\n" }); const texto = formatIntervention({ pendingLore: true, requiresApproval: false }, { root: dir });
  const [, orden] = /^node (.+)$/m.exec(texto); const partes = [...orden.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
  const r = spawnSync(process.execPath, partes, { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); assert.equal(readReceipt(dir).digest, snapshot(dir).digest);
  const guardia = readFileSync(join(import.meta.dirname, "..", "hooks", "lore-guard.mjs"), "utf8"); assert.match(guardia, /"\.lore-plugin", "entry", host, "scripts", "lore-cli\.mjs"/);
  assert.ok(localEntryPaths({ home: "H" }).opencode.replaceAll("\\", "/").endsWith(".lore-plugin/entry/opencode/scripts/lore-cli.mjs"), "si el instalador muda la entrada local, la guardia la busca donde no está");
});

test("growth from zero reports absolute bytes without a fabricated percent", () => {
  const message = formatIntervention(evaluateState(state(9_000), receipt(0, digestB)));
  assert.match(message, /0 bytes/);
  assert.doesNotMatch(message, /%/);
});

test("CLI refuses material growth without authority and preserves the old receipt", () => {
  const dir = tree({
    "CLAUDE.md": "<!-- lore:always-on -->\n- `lore/criterio.md`\n<!-- /lore:always-on -->\n",
    "lore/criterio.md": "x".repeat(29_855),
  });
  writeReceipt(dir, snapshot(dir));
  const oldReceipt = readReceipt(dir);
  writeFileSync(join(dir, "lore", "criterio.md"), "x".repeat(68_608));

  const denied = spawnSync("node", [cli, "mycelium", "receipt", "--tree", dir], { encoding: "utf8" });
  assert.equal(denied.status, 2);
  assert.match(denied.stdout, /approval|aprobación/i);
  assert.deepEqual(readReceipt(dir), oldReceipt);

  const accepted = spawnSync("node", [
    cli, "mycelium", "receipt", "--tree", dir, "--accept-always-on",
  ], { encoding: "utf8" });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(readReceipt(dir).alwaysOnBytes, 68_608);
});

// R4: `--accept-always-on` ya no es solo la autoridad del CRECIMIENTO sino la de ESCRIBIR, y
// el nombre lo dice: sin la opción el comando no escribe nada. Lo que esta prueba sigue
// probando es lo de antes —un recibo v1 actual migra a v2 sin que haga falta autoridad
// de expansión, porque `evaluateState` no inventa expansión donde no la hay— y por eso el
// nombre dice las dos cosas.
test("CLI migrates a current v1 receipt with write authority but without expansion authority", () => {
  const dir = tree({ "lore/criterio.md": "criterio\n" });
  const current = snapshot(dir);
  writeFileSync(join(dir, RECEIPT), `${current.digest}\n`);

  const result = spawnSync("node", [cli, "mycelium", "receipt", "--tree", dir, "--accept-always-on"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readReceipt(dir), {
    version: 2, digest: current.digest, alwaysOnBytes: 0, approval: "none", sweepType: "structural",
  });
});

test("exam: NotebookEdit en un árbol ajeno se bloquea; ruta suelta pasa (R16); herramienta desconocida no acusa", () => {
  const dir = tree({ "lore/criterio.md": "criterio\n" });
  const other = tree({ "lore/ajeno.md": "ajeno\n" });
  const blocked = jurisdictionBlock(dir, "NotebookEdit", { notebook_path: join(other, "nb.ipynb") });
  assert.match(blocked ?? "", /es de otro árbol/);
  // R16: una ruta fuera de todo árbol con Lore es desconocida: pasa con aviso y constancia, no se bloquea.
  assert.equal(jurisdictionBlock(dir, "NotebookEdit", { notebook_path: "/otra/parte/nb.ipynb" }), null);
  assert.equal(jurisdictionBlock(dir, "Bash", { command: "rm -rf /" }), null);
  assert.deepEqual(structuredWritePaths("Bash", { command: "x" }), []);
});

test("exam: sin recibo registrado no hay expansión que aprobar", () => {
  assert.deepEqual(evaluateState(state(100), null), { pendingLore: false, expansion: null, requiresApproval: false });
});
