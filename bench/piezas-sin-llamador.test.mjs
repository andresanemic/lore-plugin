// Ningún módulo del paquete queda sin que algo lo alcance: un manifiesto de hooks, una CLI, una importación o una orden escrita en una
// skill o un comando. Lo que corre solo quien mantiene el kit está declarado, con su motivo.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cierreDeImports } from "../scripts/cierre-de-imports.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const leer = (archivo) => readFileSync(join(repo, archivo), "utf8");
const recorre = (dir) => readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? recorre(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
const deManifiesto = () => recorre("hooks").filter((f) => f.endsWith(".json")).flatMap((f) => [...leer(f).matchAll(/hooks\/([\w-]+\.mjs)/g)].map(([, nombre]) => `hooks/${nombre}`));

test("ningún módulo del paquete queda sin que algo lo alcance, salvo los declarados con su motivo", () => {
  const modulos = ["hooks", "scripts", "skills"].flatMap(recorre).filter((f) => /\.(mjs|js|tsx)$/.test(f) && !f.includes(".test.") && !f.includes("/kernel/") && !f.endsWith("-fixture.mjs"));
  const prosa = ["skills", "commands"].flatMap(recorre).filter((f) => f.endsWith(".md")).map(leer).join("\n");
  const ordenados = modulos.filter((f) => prosa.includes(f.split("/").slice(-2).join("/")));
  const entradas = [...deManifiesto(), "hooks/opencode-plugin.js", "hooks/opencode-statusline.tui.tsx", "hooks/statusline.mjs", "scripts/lore-plugin.mjs", "scripts/lore-cli.mjs", ...ordenados];
  const alcanzados = new Set(entradas.flatMap((entrada) => cierreDeImports(entrada, { raiz: repo })));
  const declarados = JSON.parse(leer("bench/sin-llamador-declarado.json"));
  assert.ok(deManifiesto().length >= 2 && ordenados.length >= 3 && alcanzados.size > 40, "el recorrido encontró las entradas");
  assert.deepEqual(modulos.filter((f) => !alcanzados.has(f) && !declarados.some((d) => d.archivo === f)), []);
  for (const { archivo, motivo } of declarados) {
    assert.ok(existsSync(join(repo, archivo)), `${archivo}: declarado y no existe`); assert.ok(motivo.length > 20, archivo);
    assert.equal(alcanzados.has(archivo), false, `${archivo}: declarado sin llamador y sí lo tiene`);
  }
});

test("una marca de compactación sin el campo triplete se lee, y una de una versión anterior, que lo trae, también", () => {
  const base = mkdtempSync(join(tmpdir(), "marca-"));
  try {
    const guion = `const { writeCompactMark, readCompactMark } = await import(${JSON.stringify(new URL("../hooks/lore-state.mjs", import.meta.url).href)});
      const { readdirSync, readFileSync, writeFileSync } = await import("node:fs"); const { join } = await import("node:path");
      const escrita = writeCompactMark("${randomUUID()}", { cwd: "C:/a", raiz: "C:/a", trigger: "auto" }), leida = readCompactMark(escrita.session)?.raiz;
      const carpeta = join(process.env.TEMP, readdirSync(process.env.TEMP).find((n) => n.startsWith("lore-plugin-sessions"))), archivo = join(carpeta, readdirSync(carpeta).find((n) => n.startsWith("compactacion-")));
      writeFileSync(archivo, JSON.stringify({ ...JSON.parse(readFileSync(archivo, "utf8")), triplete: ["CLAUDE.md"] }));
      console.log(JSON.stringify({ campo: "triplete" in escrita, leida, anterior: readCompactMark(escrita.session)?.raiz }));`;
    const env = { ...process.env, TEMP: base, TMP: base, TMPDIR: base, HOME: base, USERPROFILE: base };
    writeFileSync(join(base, "g.mjs"), guion);
    assert.deepEqual(JSON.parse(execFileSync(process.execPath, [join(base, "g.mjs")], { encoding: "utf8", env })), { campo: false, leida: "C:/a", anterior: "C:/a" });
  } finally { rmSync(base, { recursive: true, force: true }); }
});
