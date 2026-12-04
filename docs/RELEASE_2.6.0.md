<a id="english"></a>

# Lore Plugin 2.6.0 — Keep project context through the work

> [README](../README.md) · [Español](#español)

Lore Plugin 2.6 keeps approved lessons in the files your agents can read. New projects inherit shared criteria, and bots find the criteria that apply across projects. When you delegate, Vespi records the original task, who authorizes it and what to verify, and blocks a delegation that has no registered brief. When a session starts or resumes after compaction, Lore gives the agent the paths to the project contract, the Lore index and the current state, and Claude Code asks once for any opening file that was not read; a file too large for the host to deliver in one read counts when it is read from its start.

When you hand work to another person, session or host, `RETOMAR.md` in the project root says what to verify and what to do first, and points to `FASES.md` for the current state. An authorization quoted in a handoff is a lead, not permission: the receiver compares its owner, version and scope with the current state and returns the step if any of them is missing, expired or different. Vespi’s guide starts from the task and how to check its result, with one owner by default and a specialist when it adds a different capability or an independent judgment. Before recording a new bot’s first use, check its delivery against its role, the source that governs the task and its authority. Codex’s doctor flags hooks whose content needs renewed approval in `/hooks`, and the OpenCode manual describes what the plugin does on compaction.

Tested on Claude Code, Codex and OpenCode: the automated suite passes, and a handoff from Claude Code to Codex and work after compaction were exercised in live sessions. Restart the host after updating and, in Codex, approve the changed hooks in `/hooks`; no other action is required.

---

<a id="español"></a>

# Lore Plugin 2.6.0 — Conservar el contexto del proyecto durante el trabajo

> [README](../README.md) · [English](#english)

Lore Plugin 2.6 deja las lecciones aprobadas en los archivos que tus agentes pueden leer. Un proyecto nuevo hereda criterios compartidos, y los bots encuentran los que corresponde aplicar en cada proyecto. Al delegar, Vespi registra el encargo original, quién lo autoriza y qué se debe verificar, y bloquea una delegación sin encargo registrado. Al iniciar o retomar una sesión después de compactar, Lore entrega al agente las rutas al contrato, al índice de Lore y al estado vigente, y Claude Code pide una vez los archivos de apertura que no se leyeron; un archivo demasiado grande para que el host lo entregue de una vez cuenta si se lee desde su inicio.

Cuando traspasas trabajo a otra persona, sesión o herramienta, `RETOMAR.md` en la raíz del proyecto indica qué comprobar y por dónde seguir, y remite a `FASES.md` para el estado vigente. Una autorización citada en un traspaso es una pista, no un permiso: quien recibe compara su responsable, su versión y su alcance con el estado vigente y devuelve el paso si falta alguno, está vencido o difiere. La guía de Vespi parte del encargo y de cómo comprobar su resultado, con un responsable por defecto y un especialista cuando aporta una capacidad distinta o un juicio independiente. Antes de registrar el estreno de un bot, comprueba su entrega frente a su rol, la fuente que gobierna el encargo y su autoridad. El diagnóstico de Codex señala los hooks cuyo contenido requiere nueva aprobación en `/hooks`, y el manual de OpenCode describe lo que hace el plugin al compactar.

Probado en Claude Code, Codex y OpenCode: la suite automática pasa, y un traspaso de Claude Code a Codex y el trabajo tras compactar se ejercitaron en sesiones reales. Reinicia el host después de actualizar y, en Codex, aprueba los hooks modificados en `/hooks`; no se requiere otra acción.
