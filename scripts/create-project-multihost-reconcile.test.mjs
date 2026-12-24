import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import test from "node:test";

const skillPath = new URL("../skills/create-project/SKILL.md", import.meta.url);
const walk = async (root, dir = root) => {
  const result = new Map();
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [name, bytes] of await walk(root, path)) result.set(name, bytes);
    } else result.set(relative(root, path).replaceAll("\\", "/"), await readFile(path));
  }
  return result;
};

test("create-project specifies one canonical contract, named as the area's, and a one-line pointer", async () => {
  const body = await readFile(skillPath, "utf8");
  assert.match(body, /exactly one canonical contract, `\{\{AREA_CONTRACT_FILE\}\}`/i);
  assert.match(body, /@AGENTS\.md` in `CLAUDE\.md/);
  assert.match(body, /pointer adds no criteria/i);
  assert.doesNotMatch(body, /exactly one of `CLAUDE\.md` or `AGENTS\.md`/);
});

test("create-project states the relative paths for the project and area triplets", async () => {
  const body = await readFile(skillPath, "utf8");
  for (const path of [
    "../../AGENTS.md", "../../lore/index.md", "../../FASES.md",
    "AGENTS.md", "lore/index.md", "FASES.md",
  ]) assert.ok(body.includes(path), `falta la ruta ${path}`);
});

test("the literal Cultura contract example resolves both triplets on disk", async (t) => {
  const body = await readFile(skillPath, "utf8");
  const temp = await mkdtemp(join(tmpdir(), "create-project-routes-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const area = join(temp, "Producción de Video");
  const project = join(area, "proyectos", "cultura-en-orbita");
  const paths = ["AGENTS.md", "lore/index.md", "FASES.md"];
  for (const file of paths) {
    await mkdir(join(area, "lore"), { recursive: true });
    await mkdir(join(project, "lore"), { recursive: true });
    await writeFile(join(area, file), "area\n");
    await writeFile(join(project, file), "project\n");
  }
  for (const path of [
    "../../AGENTS.md", "../../lore/index.md", "../../FASES.md",
    "AGENTS.md", "lore/index.md", "FASES.md",
  ]) {
    assert.ok(body.includes(`](\`${path}\`)`) || body.includes(`](${path})`), `ejemplo sin ${path}`);
    assert.ok((await readFile(resolve(project, path), "utf8")).length > 0, `${path} no resuelve`);
  }
});

test("the documented new-destination reconciliation preserves package bytes and adds only missing files", async (t) => {
  const body = await readFile(skillPath, "utf8");
  assert.match(body, /DEST` does not exist[\s\S]{0,500}already-built project/i);
  assert.match(body, /add only\s+missing standard files/i);
  assert.match(body, /without replacing a destination file/i);
  assert.ok(body.indexOf("DEST=\"{{AREA_PATH}}/proyectos/{{PROJECT_SLUG}}\"") < body.indexOf("DEST` does not exist"));
  assert.ok(body.indexOf("DEST` does not exist") < body.indexOf('mkdir -p "$DEST/lore"'), "clasifica el destino antes de crearlo");

  const temp = await mkdtemp(join(tmpdir(), "create-project-reconcile-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const source = join(temp, "paquete");
  const dest = join(temp, "destino");
  await mkdir(join(source, "lore"), { recursive: true });
  await mkdir(join(source, "fuente"), { recursive: true });
  await writeFile(join(source, "AGENTS.md"), Buffer.from("contrato\r\n", "utf8"));
  await writeFile(join(source, "FASES.md"), Buffer.from("fase aprobada\n", "utf8"));
  await writeFile(join(source, "lore", "criterio.md"), Buffer.from([0, 1, 2, 255]));
  await writeFile(join(source, "fuente", "acuerdo.md"), Buffer.from("origen\n", "utf8"));
  const before = await walk(source);

  await cp(source, dest, { recursive: true, errorOnExist: true, force: false });
  await writeFile(join(dest, "CLAUDE.md"), "@AGENTS.md\n", { flag: "wx" });
  await writeFile(join(dest, "lore", "index.md"), "# Índice\n", { flag: "wx" });

  const after = await walk(dest);
  for (const [path, bytes] of before) assert.deepEqual(after.get(path), bytes, `${path} cambió`);
  assert.deepEqual([...after.keys()].sort(), [...before.keys(), "CLAUDE.md", "lore/index.md"].sort());
});

test("an existing destination is compare-only and preserves both trees byte for byte", async (t) => {
  const body = await readFile(skillPath, "utf8");
  assert.match(body, /DEST` already exists[\s\S]{0,260}compare[\s\S]{0,160}Do not copy, edit, or overwrite/i);

  const temp = await mkdtemp(join(tmpdir(), "create-project-existing-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const incoming = join(temp, "paquete");
  const dest = join(temp, "destino");
  await mkdir(incoming);
  await mkdir(dest);
  await writeFile(join(incoming, "AGENTS.md"), "propuesta\n");
  await writeFile(join(dest, "AGENTS.md"), "edición local\r\n");
  await writeFile(join(dest, "local.txt"), Buffer.from([9, 8, 7]));
  const incomingBefore = await walk(incoming);
  const destBefore = await walk(dest);
  assert.notDeepEqual(incomingBefore.get("AGENTS.md"), destBefore.get("AGENTS.md"));
  assert.deepEqual(await walk(incoming), incomingBefore);
  assert.deepEqual(await walk(dest), destBefore);
});
