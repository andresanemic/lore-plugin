/**
 * stale-lore: informa qué capacidades publicadas por el kit dejaron rastro en el árbol de una persona.
 *
 * Es de solo lectura: no escribe en ninguna de las dos raíces, no marca recibos y no retira nada.
 * El rastro es un artefacto —la forma de lo que la capacidad produce—, nunca una mención: un FASES
 * que nombra una skill no prueba que alguien la usara.
 *
 * Una capacidad sin detector declarado se informa como `sinDetector`: no se afirma lo que no se midió.
 * Ningún detector trae fecha, así que el informe no dice cuándo se usó ni cuenta días.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { listOperationIds, loadOperationStateSync } from '../../vespi/core/operation-state.mjs';
import { extraeEvidencia } from '../../save-to-lore/scripts/save-to-lore.mjs';

// --- 1. Derivar capacidades centrales del arbol ---

/**
 * Deriva la lista de capacidades centrales del arbol: una skill es una capacidad.
 * La fuente es `skills/<nombre>/SKILL.md`. No hay lista hardcodeada: si el arbol
 * no tiene skills, no declara capacidades.
 */
export function leeCapacidadesCentrales(raiz) {
  const capacidades = [];
  const skillsDir = join(raiz, 'skills');
  if (!existsSync(skillsDir) || !statSync(skillsDir).isDirectory()) return capacidades;
  for (const name of readdirSync(skillsDir)) {
    if (existsSync(join(skillsDir, name, 'SKILL.md'))) capacidades.push(name);
  }
  return capacidades.sort();
}

// --- 2. Mapa de rastros: que artefacto deja cada capacidad y donde ---

const esDirectorio = (p) => {
  try { return statSync(p).isDirectory(); } catch { return false; }
};
const esArchivo = (p) => {
  try { return statSync(p).isFile(); } catch { return false; }
};

/** Recorre un directorio y devuelve los archivos cuyo contenido cumple `predicado`. */
function archivosCon(raiz, subdir, predicado, limite = 400) {
  const base = join(raiz, subdir);
  const hallados = [];
  if (!esDirectorio(base)) return hallados;
  const pila = [base];
  while (pila.length && hallados.length < limite) {
    const actual = pila.pop();
    let entradas;
    try { entradas = readdirSync(actual, { withFileTypes: true }); } catch { continue; }
    for (const e of entradas) {
      const p = join(actual, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith('.')) pila.push(p); continue; }
      if (!e.isFile() || !e.name.endsWith('.md')) continue;
      try { if (predicado(readFileSync(p, 'utf8'))) hallados.push(p); } catch {}
    }
  }
  return hallados;
}

/**
 * Rastro por capacidad: la forma de lo que produce, buscada donde el usuario trabaja.
 * `null` = sin detector declarado (no se puede afirmar stale).
 * Cada detector devuelve las fuentes halladas (vacío = no ejercida).
 */
const RASTROS = {
  'save-to-lore': (raiz) => {
    // La línea `evidencia:` no depende del idioma del Lore; la marca en español cubre lo anterior a ella.
    const pistas = archivosCon(raiz, 'lore', (t) => /\*\*Pista\b/.test(t) || extraeEvidencia(t).length > 0);
    return pistas.length ? ['lore:Pista'] : [];
  },
  'use-lore': (raiz) => {
    const fuentes = [];
    for (const contrato of ['CLAUDE.md', 'AGENTS.md']) {
      const p = join(raiz, contrato);
      if (esArchivo(p)) {
        try { if (readFileSync(p, 'utf8').includes('<!-- lore:always-on -->')) fuentes.push(`contrato:${contrato}`); } catch {}
      }
    }
    return fuentes;
  },
  'transmute-lore': (raiz) => {
    const fuentes = [];
    // Sus modos dejan artefactos: cristalizacion (CRYSTALLIZE) y MYCELIUM.
    const cristalizaciones = archivosCon(raiz, 'cristalizaciones', () => true);
    if (cristalizaciones.length) fuentes.push('cristalizaciones');
    // El recibo que deja la apertura de una sesión, y el estructural, no son un barrido.
    // Se lee aquí y no con `hooks/lore-state.mjs`: en OpenCode las skills se instalan sin esa carpeta al lado.
    try { if (JSON.parse(readFileSync(join(raiz, '.lore-mycelium'), 'utf8')).sweepType === 'full') fuentes.push('mycelium:full'); } catch {}
    return fuentes;
  },
  'create-area': (raiz) => {
    const fuentes = [];
    if (esDirectorio(join(raiz, 'lore')) && (esDirectorio(join(raiz, 'proyectos')) || esDirectorio(join(raiz, 'projects')))) {
      fuentes.push('area:lore+proyectos');
    }
    return fuentes;
  },
  'create-bot': (raiz) => {
    const fuentes = [];
    if (esDirectorio(join(raiz, 'canon')) && esDirectorio(join(raiz, 'lore')) && ['CLAUDE.md', 'AGENTS.md'].some((contrato) => esArchivo(join(raiz, contrato)))) {
      fuentes.push('bot:canon+lore+contrato');
    }
    return fuentes;
  },
  'vespi': (raiz) => {
    const fuentes = [];
    const recibos = join(raiz, '.lore', 'receipts');
    if (esDirectorio(recibos)) {
      try { if (readdirSync(recibos).some((f) => f.endsWith('.json'))) fuentes.push('recibos:kernel'); } catch {}
    }
    try {
      if (!['OPERACIONES.md', 'FASES.md'].some((archivo) => esArchivo(join(raiz, archivo)))) return fuentes.length ? fuentes : null;
      const ids = listOperationIds(raiz);
      for (const id of ids) {
        // Una operación terminada se guarda resumida, sin `checkpoints`: también es rastro.
        if (!loadOperationStateSync(raiz, id)) return null;
        fuentes.push(`operacion:${id}`);
      }
    } catch {
      return null;
    }
    const operaciones = archivosCon(raiz, 'operations', (t) => /^#\s.*recibo/im.test(t));
    if (operaciones.length) fuentes.push('operations:recibo');
    return fuentes;
  },
  // Sin detector declarado todavia: no se afirma nada sobre ellas.
  'brainstorming-lore': null,
  'create-project': null,
  'stale-lore': null,
};

// --- 3. Buscar rastro de uso ---

/** Busca el rastro de una capacidad en el árbol de la persona: `{ encontrado, fuentes, sinDetector }`. */
export function buscaRastroCapacidad(capacidad, arbol) {
  const detector = Object.hasOwn(RASTROS, capacidad) ? RASTROS[capacidad] : null;
  const fuentes = detector ? detector(arbol) : null;
  if (fuentes === null) return { encontrado: false, fuentes: [], sinDetector: true };
  return { encontrado: fuentes.length > 0, fuentes, sinDetector: false };
}

// --- 4. El informe ---

/**
 * Las capacidades salen de `kit`; el rastro se busca en `arbol`. Con una sola raíz no informa y
 * dice cuál falta: medir el kit contra sí mismo daba por usado o por muerto lo que nadie miró.
 */
export function informeStaleLore({ kit, arbol } = {}) {
  if (!kit || !esDirectorio(join(kit, 'skills'))) return { evaluadas: [], falta: 'kit' };
  if (!arbol || !esDirectorio(arbol)) return { evaluadas: [], falta: 'arbol' };
  return { evaluadas: leeCapacidadesCentrales(kit).map((capacidad) => ({ capacidad, ...buscaRastroCapacidad(capacidad, arbol) })) };
}
