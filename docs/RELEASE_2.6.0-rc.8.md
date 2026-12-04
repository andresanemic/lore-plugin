<a id="english"></a>

# Lore Plugin 2.6.0-rc.8 — Pick up where the work stopped

> [README](../README.md) · [Español](#español)

When you hand work over to another person, session or host, leave a `RETOMAR.md` in the project root. It points to the current state or operation checkpoint in `FASES.md` and tells the next person or agent what to verify and what to do first. An authorization quoted in a handoff or a remembered note is a lead, not permission: the receiver compares its owner, version or SHA, and scope with the current `FASES.md` and the active receipt, and returns the step to the owner if any of them is missing, expired or different.

After a compaction in Claude Code, the `Stop` hook asks once for the opening files that were not read, and a file too large for the host to deliver in one read is accepted when it is read from its start. The OpenCode manual now describes what the plugin does on compaction. Before recording a new bot’s first use, check its delivery against its role, source and authority. Vespi can flag separate specialists for evidence and technical review, with their reported availability.

A handoff between hosts and a bot’s first task will be tested in live sessions. A host restart is required after updating.

---

<a id="español"></a>

# Lore Plugin 2.6.0-rc.8 — Retomar donde quedó el trabajo

> [README](../README.md) · [English](#english)

Cuando traspases el trabajo a otra persona, sesión o herramienta, deja un `RETOMAR.md` en la raíz del proyecto. El archivo enlaza el estado vigente o el punto de control de la operación en `FASES.md` y le dice a quien retoma qué comprobar y por dónde seguir. Una autorización citada en un traspaso o en una nota recordada es una pista, no un permiso: quien recibe compara su responsable, su versión o SHA y su alcance con el `FASES.md` vigente y el recibo activo, y devuelve el paso a su responsable si falta alguno, está vencido o difiere.

Tras compactar en Claude Code, el hook `Stop` pide una vez los archivos de apertura que no se leyeron, y un archivo demasiado grande para que el host lo entregue de una vez se acepta si se lee desde su inicio. El manual de OpenCode ahora describe lo que hace el plugin al compactar. Antes de registrar el estreno de un bot, comprueba su entrega frente a su rol, fuente y autoridad. Vespi puede señalar por separado los roles de evidencia y revisión técnica y su disponibilidad declarada.

Las pruebas de traspaso entre hosts y de estreno de un bot se harán en sesiones reales. La actualización requiere reiniciar el host.
