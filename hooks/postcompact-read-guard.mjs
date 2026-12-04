import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { openingFiles } from "./session-opening-context.mjs";
import { readSessionRoot } from "./lore-state.mjs";

// Claude Code rechaza leer de una vez un archivo de más de ~310 KB: ahí basta una lectura desde el inicio, que es donde vive el estado vigente.
const READ_CAP = 300 * 1024;
const tooBigToRead = (file) => { try { return statSync(file).size > READ_CAP; } catch { return false; } };

try {
  const data = JSON.parse(readFileSync(0, "utf8") || "{}");
  const entries = readFileSync(data.transcript_path, "utf8").split(/\r?\n/).flatMap((line) => {
    try { const entry = JSON.parse(line); return entry && typeof entry === "object" ? [entry] : []; } catch { return []; }
  });
  const boundary = entries.findLastIndex((entry) => entry.type === "system" && entry.subtype === "compact_boundary");
  if (boundary >= 0) {
    const root = readSessionRoot(data.session_id) ?? data.cwd;
    const expected = openingFiles(root);
    const key = (file) => process.platform === "win32" ? file.toLowerCase() : file;
    const calls = new Map();
    const read = new Set();
    for (const entry of entries.slice(boundary + 1)) {
      const blocks = entry.message?.content;
      if (!Array.isArray(blocks)) continue;
      for (const block of blocks) {
        if (entry.type === "assistant" && block.type === "tool_use" && block.name === "Read" && typeof block.input?.file_path === "string") {
          const { limit, offset } = block.input;
          const file = resolve(entry.cwd ?? data.cwd ?? root, block.input.file_path);
          if ((limit == null && offset == null) || ((offset ?? 0) <= 1 && tooBigToRead(file))) calls.set(block.id, key(file));
        }
        if (entry.type === "user" && block.type === "tool_result" && !block.is_error && calls.has(block.tool_use_id)) read.add(calls.get(block.tool_use_id));
      }
    }
    const missing = expected.filter((file) => !read.has(key(file)));
    if (missing.length) {
      // shortcut: solo acredita cuerpos propios y del área, ampliar si el host expone routing verificable.
      const message = `Lore Plugin: carga posterior a compactar no acreditada. Faltan lecturas exitosas de:\n${missing.join("\n")}`;
      // Guardarraíl: el cierre se bloquea hasta que las lecturas existan; un aviso que llega después del cierre no obliga a nada. Con `stop_hook_active` el agente ya fue devuelto una vez en este turno: se suelta para no encerrarlo, y la falta queda a la vista de la persona.
      const reason = `${message}\nLéelos ahora con Read: tras compactar la lectura se hace, y el costo no es motivo para declararla pendiente. Un archivo de más de 300 KB se acredita leyéndolo desde su inicio, con limit. Solo una lectura que el host rechaza con error se declara, citando el error literal.`;
      const output = data.stop_hook_active ? { systemMessage: message } : { decision: "block", reason };
      process.stdout.write(JSON.stringify(output));
    }
  }
} catch {
  // Sin transcript legible no se inventa una falta ni se impide terminar.
}
