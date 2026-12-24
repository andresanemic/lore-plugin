// Cada obligación de una skill tiene quien la haga cumplir o está dicha como instrucción (fila H3-19), y guardar una sola Pista no obliga a
// leer el mapa entero (fila H3-21). Las listas viven en `bench/obligaciones-de-skills.mjs`.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LECTURAS_DE_SAVE, OBLIGACIONES } from "./obligaciones-de-skills.mjs";
import { skillText } from "../scripts/skill-text.mjs";
import { bytesDe, textoDe } from "./prosa-de-skills.mjs";

const kit = resolve(dirname(fileURLToPath(import.meta.url)), ".."), skill = (nombre) => skillText(join(kit, "skills", nombre)).replace(/\s+/g, " ");
const pon = (base, rel, texto) => { mkdirSync(dirname(join(base, rel)), { recursive: true }); writeFileSync(join(base, rel), texto); return join(base, rel); };
function arbol(t) {
  const dir = mkdtempSync(join(tmpdir(), "obligaciones-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  pon(dir, "CLAUDE.md", "# C\n"); pon(dir, "lore/index.md", "# I\n"); pon(dir, "lore/principios.md", "# P\n"); return dir;
}
const correHook = (evento, cwd, mas) => JSON.parse(spawnSync(process.execPath, [join(kit, "hooks", "codex-guard.mjs"), evento], { input: JSON.stringify({ cwd, ...mas }), encoding: "utf8" }).stdout || "null");
const correOrden = (...args) => spawnSync(process.execPath, [join(kit, "scripts", "lore-cli.mjs"), ...args], { encoding: "utf8" });

// Un ejercicio por guardia y por comando: corre el caso incumplido y devuelve si el kit se negó, y si deja pasar el caso cumplido.
const EJERCICIOS = {
  umbral(t) {
    const dir = arbol(t), usa = (path) => correHook("pre_tool_use", dir, { hook_event_name: "PreToolUse", session_id: randomUUID(), tool_use_id: "a", tool_name: "Write", tool_input: { file_path: join(dir, path) } });
    return usa("lore/x.md")?.hookSpecificOutput?.permissionDecision === "ask" && usa("src/x.md") === null;
  },
  "lore-sin-registrar"(t) {
    const dir = arbol(t), session_id = randomUUID(), cierra = () => correHook("stop", dir, { hook_event_name: "Stop", session_id });
    correHook("session_start", dir, { hook_event_name: "SessionStart", session_id }); const antes = cierra(); pon(dir, "lore/principios.md", "# Otro\n");
    return antes === null && cierra()?.decision === "block";
  },
  evidencia(t) {
    const dir = arbol(t); pon(dir, "notas/caso.md", "lo que pasó\n");
    const sale = (cita) => correOrden("evidencia", "--pista", pon(dir, "lore/tema.md", `# Tema\n\n## La nueva\n\nTexto.\n\nevidencia: ${cita}\n`), "--seccion", "La nueva").status;
    return sale("tema.md") === 1 && sale("../notas/caso.md") === 0;
  },
  "borrado-de-nota": (t) => correOrden("nota", "--borrar", pon(arbol(t), "notas/n.md", "---\ndestilado: lore/tema.md\n---\nx\n")).status === 1,
};

test("cada guardia y cada comando se niega cuando la obligación no se cumple", (t) => {
  const conEjecutor = OBLIGACIONES.filter((cada) => cada.clase !== "instruccion");
  for (const { id, ejecutor } of conEjecutor) {
    assert.ok(readFileSync(join(kit, ejecutor.archivo), "utf8").includes(ejecutor.nombre), `${id}: ${ejecutor.archivo} no trae ${ejecutor.nombre}`);
    assert.equal(typeof EJERCICIOS[id], "function", `${id}: tiene ejecutor y no tiene ejercicio`);
    assert.equal(EJERCICIOS[id](t), true, `${id}: no se negó, o se negó también al cumplirla`);
  }
  assert.deepEqual(Object.keys(EJERCICIOS).sort(), conEjecutor.map(({ id }) => id).sort());
});

test("el inventario tiene una entrada por fila de la tabla, y ninguna conserva las palabras de una puerta que no existe", () => {
  assert.equal(OBLIGACIONES.length, 18); assert.equal(new Set(OBLIGACIONES.map(({ id }) => id)).size, 18);
  for (const { id, skill: nombre, clase, etiqueta, ejecutor, frasesDePuerta } of OBLIGACIONES) {
    assert.equal(clase === "instruccion", ejecutor === null && etiqueta === null, id);
    for (const frase of frasesDePuerta) assert.ok(!skill(nombre).includes(frase), `${id}: «${frase}»`);
  }
});

test("use-lore nombra cada guardia y cada comando en su clase, y dice que lo demás es instrucción", () => {
  const parrafo = /\*\*What the kit does, and what is left to you\.\*\*[\s\S]*?instruction nobody checks\./.exec(skill("use-lore"))?.[0].replace(/ > /g, " ");
  assert.ok(parrafo, "el párrafo no existe");
  const [solas, alCorrerlas] = parrafo.split("answer only when run:"), negritas = (texto) => [...texto.matchAll(/\*\*([^*]+)\*\*/g)].map(([, cual]) => cual).filter((cual) => !cual.startsWith("What the kit"));
  const de = (clase) => OBLIGACIONES.filter((cada) => cada.clase === clase).map(({ etiqueta }) => etiqueta).sort();
  assert.deepEqual(negritas(solas).sort(), de("guardia")); assert.deepEqual(negritas(alCorrerlas).sort(), de("comando"));
});

test("lo que las skills dicen del recibo, de la versión y del perfil es lo que el kit hace", () => {
  for (const nombre of ["save-to-lore", "transmute-lore"]) { assert.match(skill(nombre), /mycelium receipt/, nombre); assert.match(skill(nombre), /only checks that a receipt (?:> )?newer than the writing exists/, nombre); }
  assert.match(textoDe("skills/transmute-lore/modes/upgrade.md"), /`## UPGRADE a X\.Y\.Z`/);
  const crea = textoDe("skills/create-project/SKILL.md"); assert.match(crea.slice(crea.indexOf("### 7. Verify and report")), /perfil-profesional\.md/);
});

const REMITE = /`use-lore`|`transmute-lore`|MYCELIUM|`vespi`|`create-[a-z]+`|notas\.md|handoff\.md|modes\//g;
test("toda remisión de save-to-lore a otro archivo del kit está clasificada, y ninguna clasificación quedó sin su frase", () => {
  const save = textoDe("skills/save-to-lore/SKILL.md").replace(/\n> ?/g, "\n").replace(/\s+/g, " "), tramos = [];
  for (const { frase, clase, archivos, condicion } of LECTURAS_DE_SAVE) {
    const at = save.indexOf(frase); assert.ok(at >= 0, `clasificación sin frase: ${frase}`); assert.equal(save.indexOf(frase, at + 1), -1, `frase repetida: ${frase}`);
    tramos.push([at - 60, at + frase.length + 60]); assert.ok(["siempre", "condicional", "mencion"].includes(clase));
    assert.equal(clase === "mencion", archivos.length === 0, frase); assert.equal(clase === "condicional", Boolean(condicion), frase);
  }
  for (const { index, 0: cual } of save.matchAll(REMITE)) assert.ok(tramos.some(([desde, hasta]) => index >= desde && index + cual.length <= hasta), `sin clasificar: …${save.slice(Math.max(0, index - 50), index + 60)}…`);
});

test("lo que obliga a leer guardar una sola Pista pesa la mitad o menos que en la v2.6.1", () => {
  const archivos = new Set(["skills/save-to-lore/SKILL.md", ...LECTURAS_DE_SAVE.filter(({ clase }) => clase === "siempre").flatMap((cada) => cada.archivos)]);
  const suma = [...archivos].reduce((total, rel) => total + bytesDe(rel), 0); assert.ok(suma <= 71_771, `${suma} bytes: ${[...archivos].join(", ")}`);
  assert.match(textoDe("skills/save-to-lore/SKILL.md"), /single clue[\s\S]{0,400}mycelium receipt/i);
  assert.doesNotMatch(textoDe("skills/use-lore/SKILL.md"), /before invoking another Lore skill/);
});
