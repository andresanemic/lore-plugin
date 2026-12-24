// La prosa de las skills, para las pruebas que la pesan o la comparan con la v2.6.1.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const KIT = fileURLToPath(new URL("..", import.meta.url));
const parejo = (texto) => texto.replace(/\r\n/g, "\n");

/** Los `.md` de `skills/`, menos la copia del kernel, que tiene su propia comprobación. */
export const prosaDeSkills = () => readdirSync(`${KIT}/skills`, { recursive: true }).map((rel) => `skills/${rel.replaceAll("\\", "/")}`)
  .filter((rel) => rel.endsWith(".md") && !rel.startsWith("skills/vespi/core/kernel/")).sort();
export const textoDe = (rel) => parejo(readFileSync(`${KIT}/${rel}`, "utf8"));
export const bytesDe = (rel) => Buffer.byteLength(textoDe(rel), "utf8");

/** El texto en la v2.6.1; null si el archivo no existía. Si el tag no se puede leer, falla: una comparación que se salta no compara. */
export function enLa261(rel) {
  const git = (...args) => execFileSync("git", ["-c", "safe.directory=*", ...args], { cwd: KIT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try { git("rev-parse", "--verify", "--quiet", "v2.6.1^{commit}"); } catch { throw new Error("el tag v2.6.1 no está en este clon: git fetch --tags"); }
  try { return parejo(git("show", `v2.6.1:${rel}`)); } catch { return null; }
}
