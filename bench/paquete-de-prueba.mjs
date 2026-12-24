// Solo para pruebas: no entra a `files` del paquete.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCAL_CHAIN, OPENCODE_PLUGIN } from "../scripts/installer.mjs";

/** Un paquete de prueba. `version`, `files` y `skills` cambian lo que declara; `extra`, archivos de más por ruta. */
export const makePackage = ({ version = "2.0.0", files, skills = [], extra = {} } = {}) => {
  const root = mkdtempSync(join(tmpdir(), "lore-package-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@andresanemic/lore-plugin", version, files }) + "\n");
  mkdirSync(join(root, ".codex-plugin"), { recursive: true });
  mkdirSync(join(root, "skills", "use-lore"), { recursive: true });
  mkdirSync(join(root, "hooks"), { recursive: true });
  writeFileSync(join(root, ".codex-plugin", "plugin.json"), '{"name":"lore","version":"2.0.0"}');
  writeFileSync(join(root, "skills", "use-lore", "SKILL.md"), "---\nname: use-lore\n---\n");
  mkdirSync(join(root, "skills", "vespi", "core", "kernel"), { recursive: true });
  writeFileSync(join(root, "skills", "vespi", "core", "kernel", "SOURCE.md"), "Fixed copy of the Vespi kernel **0.1.4** inside Lore Plugin **2.0.0**.\n");
  writeFileSync(join(root, "hooks", "hooks.json"), '{"hooks":{}}');
  // OpenCode carga `{plugin,plugins}/*.{ts,js}`: el adaptador y el núcleo que comparte
  // viajan en el paquete, y un fixture que los omitiera certificaría un instalador que
  // nunca instaló el hook — el defecto que este archivo ya persiguió una vez.
  // Los nombres salen de la lista del instalador: un archivo que entre a ella entra solo a este paquete.
  const contenido = {
    "opencode-plugin.js": "export const LorePlugin = async () => ({})\n",
    "session-opening-context.mjs": "export const contextFor = () => '';\n",
    "lore-guard.mjs": "export const classifyWrite = () => \"own\";\n",
    "lore-state.mjs": "export const snapshot = () => ({ fileCount: 0 });\n",
    "lore-turno.mjs": "export const marca = () => '[Lore Plugin]'; export const nivel = () => 'full';\n",
  };
  for (const archivo of OPENCODE_PLUGIN) writeFileSync(join(root, "hooks", archivo), contenido[archivo] ?? "export const pieza = true;\n");
  writeFileSync(join(root, "hooks", "opencode-statusline.tui.tsx"), "export default { id: 'lore-plugin.statusline', tui(api) { api.slots.register({ slots: { app_bottom: () => <text>[Lore Plugin]</text> } }); } };\n");
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts", "lore-plugin.mjs"), "// cli\n");
  // La entrada local y su cadena son obligatorias desde RC7: sin ellas la instalación no
  // procede, y un fixture que las omitiera certificaría un instalador que deja a la prosa
  // mandando correr un comando que el host no tiene — el defecto que esta prueba persiguió.
  writeFileSync(join(root, "scripts", "lore-cli.mjs"), "// local entry\n");
  // La cadena local es «la entrada y todo lo que importa», y desde R4 la entrada importa la
  // higiene de salida. Un fixture que la omitiera certificaria un instalador que copia una
  // entrada con un import roto: el mismo defecto que esta lista de fixtures ya persiguió.
  writeFileSync(join(root, "scripts", "hygiene.mjs"), "export const scanHygiene = () => ({ findings: [], coverage: [], notCovered: [] });\nexport const salidaHygiene = () => [];\n");
  writeFileSync(join(root, "scripts", "installer.mjs"), "// installer\n");
  mkdirSync(join(root, "skills", "use-lore", "scripts"), { recursive: true });
  writeFileSync(join(root, "skills", "use-lore", "scripts", "acuerdo.mjs"), "export const acuerdo = {};\n");
  // Y la puerta de entrada de la operacion, que `lore-turno.mjs` corre al abrir: entra en la
  // cadena local porque no importa nada del kit, y sin ella el ejecutable local no arranca.
  mkdirSync(join(root, "skills", "vespi", "core"), { recursive: true });
  writeFileSync(join(root, "skills", "vespi", "core", "operation-state.mjs"), "export const piece = true;\n");
  for (const [rel, texto] of [...skills.map((s) => [`skills/${s}/SKILL.md`, `---\nname: ${s}\n---\n`]), ...Object.entries(extra)]) {
    mkdirSync(join(root, ...rel.split("/").slice(0, -1)), { recursive: true }); writeFileSync(join(root, ...rel.split("/")), texto);
  }
  // Lo que falte de la entrada local, por la lista del instalador: una pieza nueva entra sola.
  for (const rel of LOCAL_CHAIN) if (!existsSync(join(root, ...rel.split("/")))) { mkdirSync(join(root, ...rel.split("/").slice(0, -1)), { recursive: true }); writeFileSync(join(root, ...rel.split("/")), "export const pieza = true;\n"); }
  return root;
};
