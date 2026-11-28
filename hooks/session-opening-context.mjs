import { lstatSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

const regular = (path) => { try { return lstatSync(path).isFile(); } catch { return false; } };
const contracts = (root) => ["AGENTS.md", "CLAUDE.md"].filter((name) => regular(resolve(root, name)));
const governed = (root) => contracts(root).length > 0 && regular(resolve(root, "lore", "index.md"));
const alwaysOnPaths = (root, contract) => {
  const text = readFileSync(resolve(root, contract), "utf8");
  const block = (text.match(/<!-- lore:always-on -->([\s\S]*?)<!-- \/lore:always-on -->/) || [])[1] || "";
  return [...block.matchAll(/`([^`]+\.md)`/g)].map(([, name]) => name)
    .map((name) => [name, resolve(root, name)])
    .filter(([name, path]) => !isAbsolute(name) && !name.includes("\\") && !name.split("/").includes("..")
      && !relative(root, path).startsWith(`..${sep}`) && relative(root, path) !== "..")
    .filter(([, path]) => regular(path)).map(([name]) => name);
};

export function contextFor(directory) {
  if (typeof directory !== "string" || !directory) return "";
  try {
    const cwd = resolve(directory);
    let own = cwd;
    while (!governed(own)) {
      const parent = dirname(own);
      if (parent === own) return "";
      own = parent;
    }

    const roots = [own];
    const projects = dirname(own);
    const area = dirname(projects);
    if (basename(projects) === "proyectos" && governed(area)) roots.push(area);

    const lines = [];
    for (const root of roots) {
      const names = contracts(root);
      for (const name of names) lines.push(relative(cwd, resolve(root, name)));
      for (const name of names) for (const path of alwaysOnPaths(root, name)) lines.push(relative(cwd, resolve(root, path)));
      for (const name of ["lore/index.md", "FASES.md"]) {
        const path = resolve(root, name);
        if (regular(path)) lines.push(relative(cwd, path));
      }
      if (regular(resolve(root, "lore", "index.md"))) lines.push(`Los módulos del índice están en ${relative(cwd, resolve(root, "lore")) || "."}${sep === "\\" ? "\\" : "/"}`);
    }
    if (!lines.length) return "";
    const context = [...new Set(lines), "Abre estos archivos y declara el triplete antes de decidir."].join("\n").replaceAll("\\", "/");
    return Buffer.byteLength(context, "utf8") <= 800
      ? context
      : "Hay rutas extensas en el árbol Lore. Abre estos archivos antes de decidir.";
  } catch {
    return "";
  }
}
