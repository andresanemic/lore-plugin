<a id="english"></a>

# Lore Plugin 2.6.2-rc.1 — Work resumes from a short sheet, and the guards ask before they act

> [README](../README.md) · [Español](#español)

After a compaction, the agent resumes from the operation sheet and a couple of short readings instead of reopening the whole opening set. Saving to the Lore asks the person once per turn and project, and removing or moving something from it is asked separately. Writing to another project’s Lore asks first in the three hosts, also when the path sits in a shell variable.

An operation keeps its state in `OPERACIONES.md`, written only by the kit: an edit by hand is stopped, a change made some other way is named, and `operation reseal` restores what the kit wrote or records that the person accepts what is there. In a project with no state file yet, the first operation is born in a new `FASES.md`, where an edit by hand is noticed by the seal but not stopped; `operation migrate` moves it. Whoever coordinates an operation cannot write the verifier’s verdict; another agent verifies, from the same host or from another provider, or the operation stays open. The full list of changes, limits and commands is in [the CHANGELOG](../CHANGELOG.md).

This build is tested in Claude Code, Codex and OpenCode with disposable folders before it is installed. A host restart is required after updating; in Codex the guards need approval in `/hooks`, and in OpenCode `opencode service restart`.

---

<a id="español"></a>

# Lore Plugin 2.6.2-rc.1 — El trabajo se retoma desde una hoja corta, y las guardias preguntan antes de actuar

> [README](../README.md) · [English](#english)

Después de compactar, el agente retoma desde la hoja de la operación y un par de lecturas cortas, en vez de reabrir todo el conjunto de apertura. Guardar en el Lore se le pregunta a la persona una vez por turno y proyecto, y quitar o mover algo de ahí se pregunta aparte. Escribir en el Lore de otro proyecto pregunta primero en los tres hosts, también cuando la ruta va en una variable de la terminal.

Una operación guarda su estado en `OPERACIONES.md`, que solo escribe el kit: una edición a mano se frena, un cambio hecho por otra vía se nombra, y `operation reseal` repone lo que el kit escribió o deja escrito que la persona acepta lo que hay. En un proyecto que todavía no tiene archivo de estado, la primera operación nace en un `FASES.md` nuevo, donde el sello nota una edición a mano pero no la frena; `operation migrate` la muda. Quien coordina una operación no puede escribir el veredicto del verificador; verifica otro agente, del mismo host o de otro proveedor, o la operación queda abierta. La lista completa de cambios, límites y comandos está en [el CHANGELOG](../CHANGELOG.md).

Esta compilación se prueba en Claude Code, Codex y OpenCode con carpetas desechables antes de instalarse. Requiere reiniciar el host después de actualizar; en Codex las guardias necesitan aprobación en `/hooks`, y en OpenCode `opencode service restart`.
