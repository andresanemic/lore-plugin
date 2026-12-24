// Una operación entera por la CLI, como la recorre alguien que tiene un solo proveedor: cada paso es un proceso, el hogar es temporal,
// Codex no está en el PATH y el veredicto lo escribe otro agente del mismo host. Aquí no entra ningún recibo armado en proceso.
import "../bench/temporal-propio.mjs";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { conContrato, futuro, j, opcion, run } from "../bench/operation-cli-fixture.mjs";
import { loadOperationStateSync } from "../skills/vespi/core/operation-state.mjs";

/** La operación abierta en una raíz con contrato, y `en`: un subcomando que tiene que salir bien. */
async function abierta(t) {
  const { root, id } = await conContrato(t);
  const hogar = join(root, "_hogar"); mkdirSync(hogar);
  const camino = Object.keys(process.env).find((n) => n.toUpperCase() === "PATH") ?? "PATH";
  const env = { HOME: hogar, USERPROFILE: hogar, [camino]: dirname(process.execPath) };
  const en = (sub, carga = {}, tarea) => { const r = run([sub, ...opcion(root, id), ...(tarea ? ["--task", tarea] : []), "--json", j(carga)], { env }); assert.equal(r.code, 0, `${sub}: ${r.json?.error ?? r.err}`); return r.json; };
  return { root, id, hogar, en };
}

/** Una tarea desde el plan hasta integrada: el encargo que rinde el kit, la entrega que responde sus criterios y el veredicto de otro. */
function recorrer({ root, en }, n) {
  const salida = join(root, `parte-${n}.md`);
  const { task } = en("plan", { role: "worker", question: `Escribir la parte ${n}`, scope: "solo su archivo", sources: ["lore/index.md"], done_criterion: "la parte existe", proof: "abrir el archivo",
    criteria: ["nombra la fuente"], writable_paths: [`parte-${n}.md`], ...(n === 1 ? { final_output: "f1" } : {}), output: { path: `parte-${n}.md` }, timeoutMs: 600_000, nextCheckAt: futuro() });
  const encargo = en("prompt", {}, task).prompt;
  for (const parte of [`Escribir la parte ${n}`, "c1", "nombra la fuente", `parte-${n}.md`]) assert.ok(encargo.includes(parte), parte);
  en("dispatch", { externalExecutor: "ana", launchEvidence: "visto en la lista de agentes" }, task);
  writeFileSync(salida, `Parte ${n}\n\nc1: sale de lore/index.md\n`);
  assert.equal(en("receive", { spark: "la fuente cabe en una línea" }, task).task.state, "received");
  en("review", { verdict: "accepted", reviewer: "berta", checked: ["scope", "sources", "risks"], notes: "ok" }, task);
  const { prepared } = en("verify", { prepare: true, verifier: "carla" }, task);
  writeFileSync(prepared.verdict, j({ passed: true, observation: "abrí la parte y su fuente", notCovered: [] }));
  assert.equal(en("verify", { verifier: "carla" }, task).task.state, "verified");
  assert.equal(en("integrate", { destination: salida }, task).task.state, "integrated");
}

const cierra = { verification: { verified: true, by: "Andrea", observed: true } };

/** Lo que tiene que quedar igual en las dos: todo lo verificó otro agente, nada quedó abierto y Codex no aparece. */
function sinCodex({ root, id, hogar, en }, cierre) {
  const { verification } = loadOperationStateSync(root, id);
  assert.deepEqual(verification.closure.proofs.map((p) => [p.adapter, p.verifier]), [["host-agent", "carla"], ["host-agent", "carla"]]);
  assert.equal(run(["entry", "--root", root]).json.open, false);
  assert.doesNotMatch(JSON.stringify(cierre), /codex/i);
  assert.deepEqual(readdirSync(hogar, { recursive: true }).filter((n) => /events\.jsonl$/.test(n)), [], "ninguna sesión de Codex");
  assert.equal(en("count").count.verifications.length, 2);
  return verification;
}

test("con un solo proveedor, una operación se recorre de punta a punta por la CLI y cierra completa", async (t) => {
  const o = await abierta(t);
  o.en("outputs", { outputs: [{ id: "f1", path: "parte-1.md", criterion: "la parte existe" }] });
  recorrer(o, 1); recorrer(o, 2);
  const cierre = o.en("close", cierra); assert.deepEqual([cierre.state, cierre.completion], ["closed", "complete"]);
  assert.deepEqual(sinCodex(o, cierre).notCovered, []);
});

test("si una tarea se canceló, la misma operación cierra parcial y nombra solo esa", async (t) => {
  const o = await abierta(t);
  o.en("outputs", { outputs: [{ id: "f1", path: "parte-1.md", criterion: "la parte existe" }] });
  recorrer(o, 1); recorrer(o, 2);
  const { task } = o.en("plan", { role: "worker", question: "Sobra", scope: "nada", done_criterion: "nada", proof: "nada", output: { path: "sobra.md" }, timeoutMs: 600_000, nextCheckAt: futuro() });
  assert.equal(o.en("cancel", { reason: "ya no hace falta" }, task).task.state, "cancelled");
  const cierre = o.en("close", cierra); assert.deepEqual([cierre.state, cierre.completion], ["closed", "partial"]);
  assert.deepEqual(sinCodex(o, cierre).notCovered, [`task:${task}`]);
});
