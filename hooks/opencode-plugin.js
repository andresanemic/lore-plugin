// Adaptador de OpenCode — el hook del kit en el tercer host.
//
// Este cuadro describe la versión 1. En la 2 el plugin se registra en `setup`, más abajo, y llega a los mismos manejadores.
//
// OpenCode v1.18.33 no tiene el archivo de hooks de Claude: se llega a lo mismo con un plugin
// local. Tres eventos del kit y sus equivalentes reales, leídos del binario instalado, no de
// la documentación (la adenda L5 lo exige: la rama v2 tiene otra API y no es la que corre acá).
//
//   kit / codex-guard.mjs        OpenCode v1.18.33
//   ─────────────────────────    ────────────────────────────────────────────────
//   session_start                el cuerpo de la fábrica del plugin: corre una vez
//                                al cargar, que es lo más cerca que hay de una apertura.
//                                No existe hook `session.start` en la v1.
//   pre_tool_use                 `tool.execute.before`; la puerta de delegación llama al
//                                guardia compartido y rechaza con el mismo motivo. Las
//                                escrituras siguen delegadas a las puertas `edit` nativas.
//   post_tool_use                `tool.execute.after` para decidir, y
//                                `experimental.chat.system.transform` para que el texto
//                                llegue al modelo en la petición siguiente. No hay canal
//                                de `additionalContext` en la v1.
//
// LO QUE ESTE ARCHIVO NO HACE, Y POR QUÉ:
//
//   · No copia el payload de otro host. Traduce el vocabulario de OpenCode (`write`/`edit`
//     con `filePath`, `apply_patch` con `patchText`) al que el núcleo ya entiende
//     (`Write`/`Edit` con `file_path`, `apply_patch` con `command`). Sin ese mapa,
//     `structuredWritePaths` devuelve `[]` para toda escritura de OpenCode y la guardia
//     entera pasa en silencio —el caso ciego que abre L5.
//   · No falla cerrado. El encabezado de `codex-guard.mjs` dice "Fails open on any error"
//     y el acuerdo RC4 no nombra ningún punto donde la guardia cierre; cerrar solo en
//     OpenCode haría que el mismo host bloqueara escrituras que Claude y Codex dejan pasar.
//   · No repite la línea federada de `session_start`. Esa comprobación es estática y OpenCode
//     v1 no tiene canal de apertura para ella; empujarla al prompt sería un impuesto permanente
//     por una comprobación que se hace una vez. Plan B declarado (C3): `lore-plugin mycelium
//     federated`, la misma comprobación, a demanda, en cualquier host. Lo que SÍ hace es abrir
//     cada sesión por `session.created`, que no es la línea federada sino el anclaje del
//     `session_start` de los otros dos hosts.
//
// Una sola definición default: OpenCode V1 llama server; V2 llama setup.
// Se conserva el núcleo de criterio; cada API registra y traduce sus propios eventos.

import { asksOf, chatQuestion, grantsOf, removalOf, loreQuestions, patchRemovals, pendingWrites,
  anotarDesconocidos,
  evaluateState,
  foreignLorePaths,
  ownLorePaths,
  foreignWrites,
  formatIntervention,
  jurisdictionBlock,
  structuredWritePaths,
  unknownWrites,
} from "./lore-guard.mjs";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  confirmWriteAsked,
  noteTurnStart,
  markIntervened,
  wasIntervened,
  answerChatAsks,
  namesChatAsk,
  noteChatAsk,
  fromAgentTerminal,
  isHelper,
  noteHelper,
  loreDeparted,
  nextTurn,
  noteWriteAsked,
  readReceipt,
  readServedOperation,
  readSessionBaseline,
  readSessionRoot,
  snapshot,
  writeGranted,
  writeReceipt,
  writeSessionBaseline,
  writeSessionRoot,
} from "./lore-state.mjs";
import { logHook } from "./hook-log.mjs";
import { inyeccion, nivel, semillaDePuerta } from "./lore-turno.mjs";
import { alVocabularioDelKit } from "./opencode-input.mjs";
import { contextFor, insideExited, reopenContext, treeRoot } from "./session-opening-context.mjs";
import { delegationBlock } from "./delegation-guard.mjs";
import { handEditedNotice, ownVerdict, stateEdit, stateEditReason, verdictReason } from "./codex-agents.mjs";
import { closeNeighbours, formatNeighbours, mayWrite, startNeighbourTurn, watchNeighbours } from "./protected-files.mjs";
import { shellWrites } from "./shell-words.mjs";
import { observeDelivery } from "./delivery-observer.mjs";

// `preguntar` es la pregunta nativa del host (API v2). Sin ella, la escritura en otro Lore solo se anota.
const LorePlugin = async ({ directory, worktree, preguntar = null } = {}) => {
  const directorio = typeof directory === "string" && directory ? directory : process.cwd();
  const raiz = treeRoot(directorio) ?? directorio;
  // Cada manejador deja una línea por ejecución en el registro del kit. Recibe `corrida`, donde anota cómo terminó; una lista vacía
  // de cambios es «calló». `null` en `result` es que el evento no era del kit, y no se registra.
  const registrado = (evento, manejador) => (input, output) => {
    const inicio = performance.now();
    const corrida = { result: "calló", cause: null };
    const fin = () => { if (corrida.result) logHook({ hook: "opencode-plugin.js", event: evento, root: directorio, host: "opencode", ...corrida, ms: Math.round(performance.now() - inicio) }); };
    let salida;
    try { salida = manejador(input, output, corrida); } catch (error) { if (corrida.result !== "negó") fallo(corrida, error); fin(); throw error; }
    if (typeof salida?.then !== "function") { fin(); return salida; }
    return salida.then((valor) => { fin(); return valor; }, (error) => { if (corrida.result !== "negó") fallo(corrida, error); fin(); throw error; });
  };
  const fallo = (corrida, error) => { corrida.result = "falló"; corrida.cause = error?.name ?? "Error"; };
  // Escribir en el Lore de otro proyecto lo decide la persona: una vez por proyecto, hasta que ella vuelve a escribir.
  const SIN_NADIE_MS = 500, ayudantes = { has: isHelper, add: noteHelper };
  // El servicio compartido (`serve --service`) no sabe quién lanzó la corrida, y podría ser otro agente; la suelta arranca con `--stdio`.
  const sinSaberQuien = () => fromAgentTerminal() || (process.argv.includes("serve") && !process.argv.includes("--stdio"));
  const autorizado = (sessionID) => (owner, quitado) => writeGranted({ sessionId: sessionID, owner: quitado ? removalOf(owner) : owner });
  const escrituraAjena = async (event, args, corrida) => {
    const esTerminal = ["bash", "shell"].includes(event?.tool);
    let ajeno, pendientes, propio, aMano = null, suyo = null;
    try {
      const desde = ancla(event?.sessionID);
      if (insideExited(desde)) return false;
      const carga = esTerminal ? null : alVocabularioDelKit(event?.tool, args);
      const { targets: destinos, gone: quitados } = esTerminal ? shellWrites(args?.command, { cwd: resolve(directorio, args?.workdir || "."), posix: true })
        : { targets: carga ? structuredWritePaths(carga.tool, carga.input).map((path) => resolve(directorio, path)) : [], gone: patchRemovals(carga?.input ?? args).map((path) => resolve(directorio, path)) };
      aMano = stateEdit([...destinos, ...quitados]);
      // El veredicto lo deja quien verifica: la sesión que cambió la operación con la CLI, que deja su marca, no escribe en su carpeta de verificación.
      suyo = ayudantes.has(event?.sessionID) ? null : ownVerdict([...destinos, ...quitados], (raiz, operacion) => readServedOperation(event?.sessionID, raiz) === operacion);
      ajeno = foreignLorePaths(desde, destinos);
      propio = pendingWrites(ownLorePaths(desde, destinos).filter(({ owner }) => !insideExited(owner)), quitados, autorizado(event?.sessionID));
      pendientes = pendingWrites(ajeno, quitados, autorizado(event?.sessionID));
      if (!aMano && !suyo && ajeno.length === 0 && propio.length === 0) return false;
      const vecinos = [...new Set(ajeno.map(({ owner }) => owner))];
      if (ajeno.length > 0) {
        anotarDesconocidos(desde, event.tool, ajeno.map(({ path }) => path));
        watchNeighbours({ sessionId: event?.sessionID, root: desde, ran: false, extra: vecinos, granted: autorizado(event?.sessionID) });
      }
    } catch (error) { fallo(corrida, error); return false; }
    if (aMano) { corrida.result = "negó"; corrida.cause = "estado-a-mano"; throw new Error(stateEditReason(aMano)); }
    if (suyo) { corrida.result = "negó"; corrida.cause = "veredicto-propio"; throw new Error(verdictReason(suyo)); }
    if (ajeno.length > 0) { corrida.result = "anotó"; corrida.cause = "escritura-en-otro-lore"; }
    // Guardar criterio en el Lore propio también lo decide la persona, una vez por proyecto hasta que vuelve a escribir.
    if (!preguntar || pendientes.length + propio.length === 0) return ajeno.length > 0;
    const rutas = [...pendientes, ...propio].map(({ path }) => path);
    const motivo = loreQuestions({ from: ancla(event.sessionID), own: propio, foreign: pendientes, ownLasts: "hasta tu próximo mensaje", foreignLasts: "hasta tu próximo mensaje" }).join(" ");
    const desde = performance.now(), respuesta = await preguntar({ sessionID: event.sessionID, resources: rutas, reason: motivo });
    // Sin nadie delante (`opencode run`), OpenCode rechaza solo y al instante: nadie dijo que no. Ahí el sí se pide por el chat, como en
    // Codex; un ayudante no puede pedirlo y lo deja en su informe.
    if (respuesta === "no" && performance.now() - desde < SIN_NADIE_MS) {
      corrida.result = "negó"; const ayudante = ayudantes.has(event.sessionID), code = ayudante || sinSaberQuien() ? null : noteChatAsk(event.sessionID, { owners: grantsOf([...pendientes, ...propio]) });
      throw new Error(code === null && !ayudante ? "Todavía no se hizo: falta el sí de la persona, y aquí un sí escrito no se puede tomar por el suyo. Dilo en tu respuesta con el texto listo. Puede aprobarlo en la ventana de OpenCode, o si corre `opencode run --standalone` en su propia terminal.\nNo lo hagas por otro camino." : code === null ? "Todavía no se hizo: falta el sí de la persona y aquí no se le puede pedir. Dilo en tu informe con el texto listo: quien coordina se lo pregunta y, con su sí, lo escribe."
        : chatQuestion({ questions: [motivo], code, why: "aquí se le pide por el chat" }));
    }
    if (respuesta === "no") { corrida.result = "negó"; throw new Error(`La persona no aprobó escribir en el Lore de ${[...new Set([...pendientes, ...propio].map(({ owner }) => owner))].join(", ")}. No lo intentes por otra vía: pregúntale qué prefiere.`); }
    if (respuesta === "sí") {
      const llamada = event.callID ?? `${event.tool}-${Date.now()}`;
      noteWriteAsked({ sessionId: event.sessionID, toolUseId: llamada, owners: asksOf([...pendientes, ...propio]), gives: grantsOf([...pendientes, ...propio]) }); confirmWriteAsked({ sessionId: event.sessionID, toolUseId: llamada });
      corrida.result = "preguntó";
    }
    return ajeno.length > 0;
  };
  // El número lo contesta la persona escribiendo; un comando que lo lleva se lo contestaría el agente.
  const cuidaElNumero = (event, args, corrida) => {
    if (!["bash", "shell"].includes(event?.tool) || !namesChatAsk(event?.sessionID, args?.command)) return;
    corrida.result = "negó"; throw new Error("Ese número lo contesta la persona con un mensaje suyo en el chat. Pregúntale y termina el turno.");
  };
  const puertaDeDelegacion = async (event, args, corrida) => {
    // OpenCode 2.2.5 instalado nombra sus herramientas `task` y `bash`; la documentación vigente dice `subagent` y `shell`.
    const tool = ["task", "subagent"].includes(event?.tool) ? "Agent" : ["bash", "shell"].includes(event?.tool) ? "Bash" : "";
    if (!tool) return;
    const input = tool === "Agent" ? { prompt: args?.prompt, message: args?.message } : { command: args?.command, workdir: args?.workdir || directorio };
    const reason = await delegationBlock({ cwd: args?.workdir || directorio, session_id: event?.sessionID, tool_name: tool, tool_input: input });
    if (reason) { corrida.result = "negó"; throw new Error(reason); }
  };

  // El observador de entregas, el mismo de Claude Code y Codex: deja el par pre/post en
  // `.lore-deliveries.jsonl`. El after de OpenCode no trae los argumentos; se guardan por llamada.
  const argsPorLlamada = new Map();
  const observarEntrega = async (event, input, output, corrida) => {
    if (!["task", "subagent"].includes(input?.tool)) return;
    const clave = input?.callID ?? `${input?.sessionID}:${input?.tool}`;
    const args = event === "pre" ? output?.args : argsPorLlamada.get(clave);
    if (event === "pre") argsPorLlamada.set(clave, args); else argsPorLlamada.delete(clave);
    if (!args) return;
    try {
      const salida = await observeDelivery(event, { tool_name: "Agent", tool_input: { prompt: args.prompt, message: args.message }, tool_use_id: input?.callID ?? null, session_id: input?.sessionID ?? null, cwd: args.workdir || directorio });
      const nuevo = salida?.hookSpecificOutput?.updatedInput;
      if (event === "pre" && nuevo && output?.args) {
        if (typeof nuevo.prompt === "string") output.args.prompt = nuevo.prompt;
        if (typeof nuevo.message === "string") output.args.message = nuevo.message;
        argsPorLlamada.set(clave, { ...output.args });
      }
    } catch (error) { fallo(corrida, error); /* falla abierto, como en los otros hosts */ }
  };

  // SessionStart: la fábrica del plugin es lo más cerca de una apertura que la v1 ofrece.
  // Se fija en silencio y no se evalúa nada — nadie revisa si algo está roto en el primer
  // segundo de una sesión, se empieza a trabajar.
  let apertura = null;
  try {
    const estado = insideExited(raiz) ? { fileCount: 0 } : snapshot(raiz);
    if (estado.fileCount > 0) {
      apertura = { root: raiz, estado };
      if (readReceipt(raiz) === null) writeReceipt(raiz, { ...estado, sweepType: "bootstrap" });
    }
  } catch {
    /* árbol de solo lectura: abierto */
  }

  // Una línea, una vez. El aviso de lo desconocido y la intervención del Lore no tienen
  // canal propio en la v1, y el prompt es el que el modelo lee de verdad.
  const pendientes = new Map();
  const semillasConsumidas = new Set();

  // La reapertura tras compactar (2.6.2, criterio A-12). OpenCode 2.1.4 rearma el sistema en cada petición y no conserva lo que un
  // plugin le añadió (medido el 2026-12-22): un aviso entregado una sola vez vive una sola petición, y el agente lo pierde en su
  // siguiente ciclo de herramienta. Por eso se entrega en CADA petición mientras dura una ventana, y la ventana tiene fin para que
  // esos bytes no se paguen siempre:
  //
  //   abre    con `session.compacted` o `session.compaction.ended`;
  //   cubre   lo que queda del turno en que se compactó y el turno siguiente entero, que es donde el agente retoma y decide;
  //   cierra  cuando la persona escribe por segunda vez después de compactar, o cuando la sesión se borra.
  //
  // Cada entrada guarda cuántos mensajes de la persona llegaron desde la compactación. Otra compactación la pone en cero.
  // Aquí el kit entrega y nada más: no comprueba que se haya leído ni bloquea el cierre del turno (decisión 3 de la spec).
  const MENSAJES_QUE_CIERRAN = 2;
  const reaperturas = new Map();
  const NOTA_REAPERTURA = "Lore Plugin en OpenCode: el aviso de sesión compactada no queda en la conversación. Se repite en cada petición hasta que termine el turno siguiente a la compactación; después, si necesitas la hoja o el criterio, ábrelos desde sus archivos.";
  const bytesDe = (texto) => Buffer.byteLength(texto, "utf8");
  // El aviso de reapertura para esta petición. `ocupado` son los bytes que el kit ya añadió en ella: la capacidad medida del host
  // cuenta todo lo añadido, así que el aviso se arma con lo que queda. Nunca lanza: si los módulos no cargan, lo dice en una línea.
  async function reapertura(sessionID, raizSesion, ocupado) {
    try {
      const { capacityFor } = await import("./reopen-payload.mjs");
      const { text } = await reopenContext({ root: raizSesion, source: "compact", sessionId: sessionID, capacityBytes: Math.max(0, capacityFor("opencode") - ocupado) });
      return text;
    } catch (error) {
      return `Sesión compactada. Lore Plugin no pudo cargar la reapertura en OpenCode (${comoDato(error?.code ?? error?.name ?? "error")}): no entrega la hoja ni el criterio. Antes de decidir, lee el archivo de estado y lore/index.md de ${comoDato(String(raizSesion).replaceAll("\\", "/"))}; si coordinas una operación, recarga la skill vespi y lee su hoja.`;
    }
  }
  const encolar = (sessionID, texto) => {
    if (typeof sessionID !== "string" || !sessionID) return;
    if (typeof texto !== "string" || texto === "") return;
    const previo = pendientes.get(sessionID);
    pendientes.set(sessionID, previo ? `${previo}\n${texto}` : texto);
  };

  // La puerta se siembra AQUÍ, al abrir, y no en el primer turno. `experimental.chat.system.transform`
  // es el único canal de la v1 que muta `output.system`, o sea el único que alcanza al modelo; su
  // inyección depende de `chat.message`, que cuenta turnos humanos y devuelve temprano. Con la
  // ventana sin sembrar, el veredicto esperaba a ese guard: para cuando llegaba, la persona ya había
  // escrito y el modelo ya había formulado su respuesta. Sembrarla no puede hacer que el sistema
  // hable antes del primer mensaje —eso no lo puede ningún hook— y sí que no espere a que el modelo
  // ya haya acted, que es la diferencia entre esto y un `UserPromptSubmit`.
  //
  // `veredictoSemilla` se guarda aparte del texto encolado por una sola razon, y es para no
  // decirlo dos veces: cuando el guard ya corrió, la inyección del turno lleva el veredicto
  // dentro de su propio texto, y repetirlo en el mismo prompt del sistema es gasto, no énfasis.
  let veredictoSemilla = null;
  try {
    if (!insideExited(raiz)) veredictoSemilla = semillaDePuerta({ raiz });
  } catch {
    /* el techo no se cambia: la puerta vuelve a decir su motivo en la inyección del turno */
  }

  // Lo que el prompt del sistema publica lo lee el modelo como instrucción, así que una ruta
  // que viene de `tool_input` viaja como dato: una línea, sin caracteres de control, y
  // acotada. Una ruta con salto de línea no puede inyectar una instrucción en ese canal (H10).
  const MAX_DATO = 200;
  const comoDato = (valor) => String(valor)
    .replace(/[\r\n\t\v\f\0]+/g, " ")
    // eslint-disable-next-line no-control-regex -- quitar los controles es el punto
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, MAX_DATO);
  const listaDeDatos = (valores) => (Array.isArray(valores) ? valores : []).map(comoDato).filter(Boolean).join(", ");

  // El motivo de un fallo, como dato y no como frase: acota y quita lo que en ese canal seria una
  // instruccion. Un error que no se puede leer no sirve para depurar nada.
  const motivoDe = (error) => comoDato(error?.message ?? error);

  // La jurisdicción se ancla donde abrió la sesión, no en el cwd: en OpenCode el directorio
  // de instancia es el que se le pasó al host. Sin session.start se learns en el primer
  // evento de la sesión, que llega con su sessionID.
  function ancla(sessionID) {
    if (typeof sessionID !== "string" || sessionID === "") return raiz;
    const registrada = readSessionRoot(sessionID);
    if (!registrada) writeSessionRoot(sessionID, directorio);
    return registrada ?? directorio;
  }

  function armar(sessionID, raizSesion) {
    if (typeof sessionID !== "string" || sessionID === "") return;
    if (insideExited(raizSesion) || readSessionBaseline(sessionID, raizSesion)) return;
    // El estado se toma AQUÍ, en el momento de la apertura, y no del snapshot de la carga del
    // host: entre que el host cargó y que esta sesión abrió, otro dueño puede haber escrito.
    // Copiar el de la carga metería ese cambio del lado de la sesión, y el kit lo contaría como
    // suyo — justo lo que la postergación de `PostToolUse` existe para que no pase.
    let estado = null;
    try {
      estado = snapshot(raizSesion);
    } catch {
      estado = apertura && apertura.root === raizSesion ? apertura.estado : null;
    }
    if (estado && estado.fileCount > 0) writeSessionBaseline(sessionID, raizSesion, estado);
  }

  const turnosHumanos = new Map();

  return {
    "chat.message": registrado("chat.message", (input, output, corrida) => {
      try {
        const sessionID = input?.sessionID;
        if (!sessionID || output?.message?.role !== "user") return;
        const previous = turnosHumanos.get(sessionID);
        if (input?.messageID && previous?.messageID === input.messageID) return;
        const ventana = reaperturas.get(sessionID);
        if (ventana && (ventana.humanos += 1) >= MENSAJES_QUE_CIERRAN) reaperturas.delete(sessionID);
        noteTurnStart(sessionID);
        if (typeof input.text === "string" && !ayudantes.has(sessionID) && !sinSaberQuien()) answerChatAsks(sessionID, input.text);
        const raizSesion = ancla(sessionID);
        startNeighbourTurn(sessionID, readSessionRoot(sessionID) ?? raiz);
        const turno = nextTurn(sessionID, raizSesion);
        turnosHumanos.set(sessionID, { turno, messageID: input?.messageID });
      } catch (error) { fallo(corrida, error); }
    }),
    // Apertura de una sesión en un host que ya estaba cargado. La v1 no tiene hook
    // `session.start` — eso sí es cierto — pero el bus publica `session.created` y el runtime lo
    // entrega a `event` en cada plugin del directorio de la instancia. Es la única apertura POR
    // SESIÓN que hay: el cuerpo de la fábrica corre una vez, al cargar, y alcanza para la
    // primera. Sin esto, la segunda sesión de un mismo proceso no tendría apertura en ninguna
    // parte, y su base se fijaría en el primer evento de herramienta, ya con dentro cualquier
    // cambio de otro dueño — el desfase quedaría tragado y en silencio.
    event: registrado("event", (carga, _, corrida) => {
      try {
        const ev = carga && carga.event;
        if (!ev || !["session.created", "session.deleted", "session.compacted", "session.compaction.ended"].includes(ev.type)) { corrida.result = null; return; }
        const id = ev.properties?.info?.id ?? ev.properties?.sessionID ?? ev.data?.sessionID;
        if (typeof id !== "string" || id === "") return;
        if (ev.properties?.info?.parentID ?? ev.data?.info?.parentID ?? ev.data?.parentID) ayudantes.add(id);
        if (ev.type === "session.compacted" || ev.type === "session.compaction.ended") {
          reaperturas.set(id, { humanos: 0 });
          return;
        }
        if (ev.type === "session.deleted") {
          reaperturas.delete(id);
          pendientes.delete(id);
          semillasConsumidas.delete(id);
          turnosHumanos.delete(id);
          return;
        }
        const raizSesion = ancla(id);
        armar(id, raizSesion);
      } catch (error) {
        fallo(corrida, error);
        // El bus es del host y el runtime llama a `event` sin try: un manejador que revienta
        // se lleva por delante el bus entero, que es la parte compartida. Fallo abierto, siempre.
      }
    }),

    dispose() { pendientes.clear(); semillasConsumidas.clear(); turnosHumanos.clear(); reaperturas.clear(); },

    "tool.execute.before": registrado("tool.execute.before", async (input, output, corrida) => {
      cuidaElNumero(input, output?.args, corrida);
      await puertaDeDelegacion(input, output?.args, corrida);
      await observarEntrega("pre", input, output, corrida);
      let carga;
      let jurisdiccion;
      try {
        const sessionID = input && input.sessionID;
        jurisdiccion = ancla(sessionID);
        armar(sessionID, jurisdiccion);
        carga = alVocabularioDelKit(input && input.tool, output && output.args);
      } catch (error) {
        fallo(corrida, error);
        return;
      }
      if (await escrituraAjena(input, output?.args, corrida)) return;
      if (!carga) return;

      let bloquea = null;
      let desconocidos = [];
      try {
        bloquea = jurisdictionBlock(jurisdiccion, carga.tool, carga.input);
        if (!bloquea) desconocidos = unknownWrites(jurisdiccion, carga.tool, carga.input);
      } catch (error) {
        fallo(corrida, error);
        // Un payload que el núcleo no sabe leer, o un disco que no responde, deja pasar.
        // El bloqueo no vive dentro de este try: sale después, con su motivo a la vista.
        return;
      }

      // La V1 del plugin no puede abrir el prompt nativo desde este hook. Deja pasar
      // únicamente la escritura estructurada para que la herramienta de archivo aplique
      // sus puertas `external_directory` y `edit` antes de mutar. Una regla host `deny`
      // sigue bloqueando; no escribimos una concesión ni aprobamos comandos de shell aquí.
      if (bloquea) {
        anotarDesconocidos(jurisdiccion, carga.tool, foreignWrites(jurisdiccion, carga.tool, carga.input));
        corrida.result = "anotó"; corrida.cause = "escritura-en-otro-lore";
        return;
      }
      if (desconocidos.length === 0) return;
      anotarDesconocidos(jurisdiccion, carga.tool, desconocidos);
      encolar(input?.sessionID, `Quedó anotada una escritura fuera de un árbol con Lore, que está permitida: ${listaDeDatos(desconocidos)}`);
      corrida.result = "anotó";
    }),

    "tool.execute.after": registrado("tool.execute.after", async (input, _, corrida) => {
      await observarEntrega("post", input, undefined, corrida);
      // Este host no tiene cierre de turno donde detener al agente: lo que cambió en el Lore vecino se dice en la petición siguiente.
      try {
        const desde = readSessionRoot(input?.sessionID) ?? raiz;
        if (mayWrite(input?.tool) && !insideExited(desde)) {
          const cambios = watchNeighbours({ sessionId: input?.sessionID, root: desde, granted: autorizado(input?.sessionID) });
          if (cambios.length > 0) { encolar(input.sessionID, formatNeighbours(cambios)); closeNeighbours(input.sessionID, desde, { closed: false }); corrida.result = "habló"; corrida.cause = "lore-vecino-cambiado"; }
        }
        if (mayWrite(input?.tool)) {
          const { handEdited } = await import("../skills/vespi/core/operation-state.mjs");
          const editadas = handEdited(desde).filter(({ mark }) => !wasIntervened(input.sessionID, desde, { digest: mark }) && markIntervened(input.sessionID, desde, { digest: mark }));
          if (editadas.length > 0) { encolar(input.sessionID, handEditedNotice(desde, editadas)); corrida.result = "habló"; corrida.cause = "estado-a-mano"; }
        }
      } catch (error) { fallo(corrida, error); }
      try {
        const sessionID = input && input.sessionID;
        const jurisdiccion = readSessionRoot(sessionID) ?? raiz;
        if (insideExited(jurisdiccion)) { if (corrida.result === "calló") { corrida.result = "omitió"; corrida.cause = "árbol-que-salió-de-lore"; } return; }
        const actual = snapshot(jurisdiccion);
        if (actual.fileCount === 0) return;

        // Postergación: sin base, el primer avistamiento la fija y no interviene. Con base,
        // solo evalúa cuando ESTA sesión se apartó de ella.
        let base = readSessionBaseline(sessionID, jurisdiccion);
        if (!base) {
          writeSessionBaseline(sessionID, jurisdiccion, apertura?.root === jurisdiccion ? apertura.estado : actual);
          return;
        }
        if (!loreDeparted(base, actual)) return;

        let registrado = readReceipt(jurisdiccion);
        if (registrado === null) {
          const baseRecibo = base ?? (apertura?.root === jurisdiccion ? apertura.estado : null);
          if (!baseRecibo) {
            writeReceipt(jurisdiccion, { ...actual, sweepType: "bootstrap" });
            return;
          }
          try { registrado = writeReceipt(jurisdiccion, { ...baseRecibo, sweepType: "bootstrap" }); }
          catch { registrado = { version: 2, ...baseRecibo }; }
        }
        const resultado = evaluateState(actual, registrado);
        if (!resultado.pendingLore && !resultado.requiresApproval) {
          if (registrado.version === 1) writeReceipt(jurisdiccion, actual);
          return;
        }
        encolar(sessionID, formatIntervention(resultado, { root: jurisdiccion }));
        corrida.result = "habló";
      } catch (error) {
        /* abierto: un guard que se cae no puede ser el que frena el trabajo */
        fallo(corrida, error);
      }
    }),

    // Fuera de la ventana de reapertura este hook es síncrono, como siempre. Dentro devuelve una promesa, porque armar el aviso
    // carga módulos. En la API v2, OpenCode 2.1.4 espera lo que devuelve el manejador de `session.hook` (lo envuelve en
    // `Promise.resolve`; leído del binario instalado, sin probar en el host). En la v1 no se comprobó: esa forma no cargó en 2.1.4.
    "experimental.chat.system.transform": registrado("experimental.chat.system.transform", (input, output, corrida) => {
      if (!output || !Array.isArray(output.system)) { corrida.result = "omitió"; corrida.cause = "sin-system"; return; }
      const antes = output.system.length;
      const sesion = input?.sessionID;
      if (reaperturas.has(sesion)) {
        // Primero lo demás que el kit dice en esta petición, para saber cuánto ocupa; el aviso de reapertura va delante de todo.
        const raizSesion = ancla(sesion);
        const propio = { system: [] };
        elResto(input, propio, corrida);
        const partes = propio.system.filter((texto) => typeof texto === "string" && texto !== "");
        const ocupado = partes.reduce((suma, texto) => suma + bytesDe(texto), bytesDe(NOTA_REAPERTURA));
        return reapertura(sesion, raizSesion, ocupado).then((texto) => {
          // Un árbol sin Lore gobernado no tiene reapertura: la petición lleva lo de siempre y nada más.
          const todo = texto ? [NOTA_REAPERTURA, texto, ...partes] : partes;
          try { output.system.push(...todo); if (todo.length > 0 && corrida.result === "calló") corrida.result = "habló"; }
          catch (error) { fallo(corrida, error); }
        });
      }
      const anclada = typeof sesion === "string" ? readSessionRoot(sesion) : null;
      const aperturaActual = contextFor(ancla(sesion), { absolute: Boolean(anclada && anclada !== directorio) });
      if (aperturaActual) {
        try { output.system.push(aperturaActual); }
        catch (error) { fallo(corrida, error); }
      }
      elResto(input, output, corrida);
      if (corrida.result === "calló" && output.system.length > antes) corrida.result = "habló";
    }),
  };

  // Lo que el kit dice en cada petición además de la apertura: el aviso de la guardia, la semilla de la puerta y el registro del turno.
  function elResto(input, output, corrida) {
    const sessionID = input?.sessionID;
    let aviso = pendientes.get(sessionID) ?? null;
    pendientes.delete(sessionID);
    if (typeof sessionID === "string" && !semillasConsumidas.has(sessionID)) {
      semillasConsumidas.add(sessionID);
      if (veredictoSemilla) aviso = aviso ? `${veredictoSemilla}\n${aviso}` : veredictoSemilla;
    }

    // Lo que esta peticion va a decir de la semilla, y que arbol es el suyo. Tres formas de
    // callarla, y las tres se deciden aqui y no en la fabrica: el turno ya la dijo, la sesion no
    // es el arbol donde se sembro, o la perilla esta apagada —que se lee en este momento y no
    // al cargar la fabrica, porque `LORE_ESTADO_DIR` todavia no esta puesto en ese instante.
    const injectionDelTurno = { texto: null };
    let raizSesion = raiz;

    // Escribir en el canal del host es lo unico que puede fallar aqui. Si falla, queda en el registro del kit con su causa y no en la
    // terminal: OpenCode dibuja ahi su pantalla, y una linea suelta la persona la ve encima, como un error suyo.
    const alSistema = (texto) => {
      if (typeof texto !== "string" || texto === "") return true;
      try {
        output.system.push(texto);
        return true;
      } catch (error) {
        fallo(corrida, error);
        return false;
      }
    };

    // El aviso sin la semilla cuando esta peticion ya la dijo por otro camino, cuando la sesion
    // no es el arbol donde se sembro, o cuando la perilla esta apagada. La semilla es una LINEA
    // propia de la cola —no una frase pegada dentro de otro texto— porque es lo unico que se
    // puede quitar sin perder el aviso de la guardia, que viaja en la misma cola.
    const sinSemilla = (texto) => {
      if (typeof texto !== "string" || veredictoSemilla === null) return texto;
      const yaLaDijoElTurno = injectionDelTurno.texto !== null && injectionDelTurno.texto.includes(veredictoSemilla);
      if (!yaLaDijoElTurno && raizSesion === raiz && nivel() !== "off") return texto;
      return texto.split("\n").filter((linea) => linea !== veredictoSemilla).join("\n");
    };

    // El registro del turno viaja por el MISMO canal que el aviso de la guardia, y en la
    // misma petición: son las dos cosas que el sistema tiene que saber antes de que el
    // modelo responda, y separarlas costaría un disparo del hook por cada una.
    try {
      const sessionID = input && input.sessionID;
      raizSesion = (typeof sessionID === "string" ? readSessionRoot(sessionID) : null) ?? raiz;
      // Solo chat.message cuenta a la persona. Las peticiones auxiliares y los ciclos
      // internos del modelo no crean turnos ni consumen la apertura.
      const turno = turnosHumanos.get(sessionID)?.turno;
      if (!turno || insideExited(raizSesion)) { alSistema(sinSemilla(aviso)); return; }
      const r = inyeccion({
        raiz: raizSesion,
        turno: turno === 1 ? null : turno,
        nivel: nivel(),
      });
      if (r.inyectar && r.texto) {
        injectionDelTurno.texto = r.texto;
        alSistema(r.texto);
      }
    } catch (error) {
      fallo(corrida, error);
      // Fallo abierto, que es el techo declarado y no se cambia: una puerta que no puede
      // abrirse no puede ser la que tumba la sesion. Lo que si se cambia es el silencio. Con el
      // catch mudo, la inyeccion no llegaba y el turno seguía como si no hubiera puerta —que es
      // el defecto, no la garantia— y nadie tenía forma de saber que el registro en vigor se
      // acababa de saltar. Se dice que fallo y por que, por el mismo canal que el aviso.
      alSistema(`En este turno no se pudo leer cómo quieren trabajar ni qué operación hay abierta (${motivoDe(error)}). El trabajo sigue; si vas a coordinar, míralo con operation entry.`);
    }
    alSistema(sinSemilla(aviso));
  }
};

// API v2 documentada: https://opencode.ai/v2/docs/build/plugins/migrate-v1
export default {
  id: "lore-plugin",
  server: LorePlugin,
  async setup(ctx) {
    // La pregunta sale aunque la persona permita todo: es una acción propia del kit y su efecto se fija aquí.
    const ACCION = "lore_write";
    let preguntar = null;
    if (typeof ctx.permission?.assert === "function" && typeof ctx.permission?.hook === "function") {
      await ctx.permission.hook("evaluate", (event) => { if (event.action === ACCION && event.effect !== "deny") event.effect = "ask"; });
      preguntar = async ({ sessionID, resources, reason }) => {
        try { await ctx.permission.assert({ sessionID, action: ACCION, resources, metadata: { reason } }); return "sí"; }
        catch (error) {
          if (/Declined|Rejected|Denied/i.test(`${error?.name} ${error?._tag} ${error?.message}`)) return "no";
          logHook({ hook: "opencode-plugin.js", event: "permission.assert", root: ctx.location.directory, host: "opencode", result: "falló", cause: error?.name ?? "Error" });
          return "sin respuesta";
        }
      };
    }
    const hooks = await LorePlugin({ directory: ctx.location.directory, preguntar });
    const controller = new AbortController();
    await ctx.session.hook("prompt", event => {
      hooks.event({ event: { type: "session.created", properties: { info: { id: event.sessionID } } } });
      hooks["chat.message"]({ sessionID: event.sessionID, messageID: event.messageID, text: event.prompt?.text }, { message: { role: "user" } });
    });
    await ctx.session.hook("context", async event => {
      const output = { system: [] };
      await hooks["experimental.chat.system.transform"]({ sessionID: event.sessionID }, output);
      try { for (const text of output.system) event.system.push({ type: "text", text }); }
      catch (error) { logHook({ hook: "opencode-plugin.js", event: "session.context", root: ctx.location.directory, host: "opencode", result: "falló", cause: error?.name ?? "Error" }); }
    });
    // OpenCode 2 llama `id` a la llamada, y nunca `callID` (visto en 2.1.4, 2026-12-24).
    await ctx.tool.hook("execute.before", event => hooks["tool.execute.before"](
      { sessionID: event.sessionID, tool: event.tool, callID: event.id ?? event.callID }, { args: event.input }));
    await ctx.tool.hook("execute.after", event => hooks["tool.execute.after"](
      { sessionID: event.sessionID, tool: event.tool, callID: event.id ?? event.callID }));
    const subscription = (async () => {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) hooks.event({ event });
    })().catch(error => {
      if (!controller.signal.aborted) logHook({ hook: "opencode-plugin.js", event: "event.subscribe", root: ctx.location.directory, host: "opencode", result: "falló", cause: error?.name ?? "Error" });
    });
    return async () => { controller.abort(); await subscription; hooks.dispose(); };
  },
};
