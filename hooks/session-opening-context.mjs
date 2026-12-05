import { lstatSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fasesFileOf } from "../skills/vespi/core/operation-state.mjs";

const regular = (path) => { try { return lstatSync(path).isFile(); } catch { return false; } };
const contracts = (root) => ["AGENTS.md", "CLAUDE.md"].filter((name) => regular(resolve(root, name)));
const governed = (root) => contracts(root).length > 0 && regular(resolve(root, "lore", "index.md"));
const stateFile = (root) => { const path = fasesFileOf(root); return regular(path) ? relative(root, path) : null; };

export function resolveLoreRoot(directory, maxDepth = 12) {
  if (typeof directory !== "string" || !directory) return null;
  let root = resolve(directory);
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    if (governed(root)) return root;
    const parent = dirname(root);
    if (parent === root) return null;
    root = parent;
  }
  return null;
}

const alwaysOnPaths = (root, contract) => {
  const text = readFileSync(resolve(root, contract), "utf8");
  const block = (text.match(/<!-- lore:always-on -->([\s\S]*?)<!-- \/lore:always-on -->/) || [])[1] || "";
  return [...block.matchAll(/`([^`]+\.md)`/g)].map(([, name]) => name)
    .map((name) => [name, resolve(root, name)])
    .filter(([name, path]) => !isAbsolute(name) && !name.includes("\\") && !name.split("/").includes("..")
      && !relative(root, path).startsWith(`..${sep}`) && relative(root, path) !== "..")
    .filter(([, path]) => regular(path)).map(([, path]) => path);
};

export function openingRoots(directory) {
  const own = resolveLoreRoot(directory);
  if (!own) return [];
  const projects = dirname(own);
  const area = dirname(projects);
  return ["proyectos", "projects"].includes(basename(projects)) && governed(area) ? [own, area] : [own];
}

export function openingFiles(directory) {
  return [...new Set(openingRoots(directory).flatMap((root) => {
    const names = contracts(root);
    return [...names, "lore/index.md", stateFile(root), "lore/identidad.md", "lore/principios.md", "lore/enrutamiento.md", "lore/routing.md"]
      .filter(Boolean).map((file) => resolve(root, file)).filter(regular)
      .concat(names.flatMap((name) => alwaysOnPaths(root, name)));
  }))];
}

// Lo que se relee tras compactar: contrato, índice, estado y enrutamiento de cada árbol. Identidad, principios y módulos se abren por tarea desde el índice, no todos de una vez.
export function essentialOpeningFiles(directory) {
  return [...new Set(openingRoots(directory).flatMap((root) => [...contracts(root), "lore/index.md", stateFile(root), "lore/enrutamiento.md", "lore/routing.md"]
    .filter(Boolean).map((file) => resolve(root, file)).filter(regular)))];
}

export function contextFor(directory, { absolute = false, compacted = false } = {}) {
  const roots = openingRoots(directory);
  if (!roots.length) return "";
  try {
    const groups = [];
    const seen = new Set();
    const addFile = (root, path, target) => {
      const absolutePath = resolve(root, path);
      if (!seen.has(absolutePath)) { seen.add(absolutePath); target.push(absolute ? relative(root, absolutePath).replaceAll("\\", "/") : relative(resolve(directory), absolutePath).replaceAll("\\", "/")); }
    };
    for (const root of roots) {
      const group = { base: absolute ? `Base: ${resolve(root).replaceAll("\\", "/")}` : null, essential: [], optional: [] };
      const names = contracts(root);
      names.forEach((name) => addFile(root, name, group.essential));
      addFile(root, "lore/index.md", group.essential);
      const state = stateFile(root);
      if (state) addFile(root, state, group.essential);
      if (compacted) {
        for (const routing of ["lore/enrutamiento.md", "lore/routing.md"]) {
          if (regular(resolve(root, routing))) addFile(root, routing, group.essential);
        }
      }
      for (const name of names) alwaysOnPaths(root, name).forEach((path) => addFile(root, path, group.optional));
      group.optional.push(`Los módulos del índice están en ${absolute ? "lore" : relative(resolve(directory), resolve(root, "lore")) || "."}${sep}`);
      groups.push(group);
    }
    const footer = "Abre estos archivos antes de decidir.";
    const withinHostLimit = (value) => Buffer.byteLength(value, "utf8") <= 1024
      && Buffer.byteLength(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: value } }), "utf8") <= 1024;
    const lines = [];
    for (const [index, { base, essential, optional: paths }] of groups.entries()) {
      if (base) lines.push(base);
      lines.push(...essential);
      const laterEssentials = groups.slice(index + 1).flatMap(({ base, essential }) => base ? [base, ...essential] : essential);
      for (const line of paths) {
        const candidateLines = [...lines, line, ...laterEssentials, footer];
        if (withinHostLimit(candidateLines.join("\n"))) lines.push(line);
      }
    }
    lines.push(footer);
    return lines.join("\n").replaceAll("\\", "/");
  } catch {
    return "";
  }
}
