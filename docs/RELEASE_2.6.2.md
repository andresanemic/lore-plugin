<a id="english"></a>

# Lore Plugin 2.6.2 — Work resumes where it stopped, and you are asked before the Lore changes

> [README](../README.md) · [Español](#español)

After compaction, the kit brings back only what the operation needs: its sheet, the criteria it declares, and, without a sheet, the live part of the state and the index. The rest is not reread. The sheet dates its step in progress and says when the operation moved on without it. In OpenCode the kit delivers that sheet and list, but nothing checks that they were read.

Before an agent writes in the Lore, yours or another project's, you are asked: by the host in Claude Code and OpenCode, by the agent in the chat in Codex, where your yes carries a number. The question covers Markdown files inside `lore/` or `canon/`, written with the host's tools or the commands the README names. When any other command changes your own Lore there is no question, and only the receipt shows it. What changed in another project's Lore without the kit seeing your approval is named after the turn.

The automated suite passes, and this version was tested in Claude Code, Codex and OpenCode, in throwaway folders and in daily work; independent reviews found problems that are fixed here. Restart the host after updating. In Codex, approve the changed guards in `/hooks`. In OpenCode, stop the service before installing, start it again afterwards, and run `opencode-permissions` again with `--write` if your `opencode.json` is from an earlier version of the kit. If you update from a marketplace, also run the command the README gives to renew the local command. Each open task needs `commission_path`, because a commission placed only in `sources` no longer counts. `doctor` now exits with 1 when something is missing or out of date, and a script of yours that uses that code may receive it.

One provider is enough to finish an operation: another agent of the same host can verify, and the agent that did the work does not verify it. A delivery that leaves a numbered criterion unanswered comes back once; if it still misses one, it stays rejected until someone launches the task again. The first operation of a project is born in `OPERACIONES.md`, where the kit stops an edit by hand; one that an earlier version left in `FASES.md` is noticed but not stopped until `operation migrate` moves it.

The guards keep delegated work honest and traceable. They are not a security boundary: they run as your own user, and another program that reads or writes files by itself is not seen by any of them. In Claude Code, a launch the guard stops carries the label “hook error”, which belongs to the host. The README names the other limits, and the [CHANGELOG](../CHANGELOG.md) has every change.

---

<a id="español"></a>

# Lore Plugin 2.6.2 — El trabajo se retoma donde quedó, y se te pregunta antes de cambiar el Lore

> [README](../README.md) · [English](#english)

Después de compactar, el kit trae de vuelta solo lo que la operación necesita: su hoja, los criterios que declara y, si no hay hoja, la parte viva del estado y el índice. Lo demás no se relee. La hoja fecha su paso en curso y dice cuándo la operación siguió sin ella. En OpenCode el kit entrega esa hoja y esa lista, pero nada comprueba que se hayan leído.

Antes de que un agente escriba en el Lore, el tuyo o el de otro proyecto, se te pregunta: el programa en Claude Code y OpenCode, y el agente por el chat en Codex, donde tu sí lleva un número. La pregunta cubre los archivos Markdown de `lore/` o `canon/`, escritos con las herramientas del programa o con los comandos que nombra el README. Si otro comando cambia tu propio Lore no hay pregunta, y solo el recibo lo muestra. Lo que cambió en el Lore de otro proyecto sin que el kit te viera aprobarlo se nombra al cierre del turno.

La suite automática pasa, y esta versión se probó en Claude Code, Codex y OpenCode, en carpetas desechables y en trabajo diario; revisiones independientes encontraron problemas que quedan corregidos aquí. Reinicia el programa después de actualizar. En Codex, aprueba en `/hooks` las guardias que cambiaron. En OpenCode, detén el servicio antes de instalar, vuelve a abrirlo después, y corre otra vez `opencode-permissions` con `--write` si tu `opencode.json` es de una versión anterior del kit. Si actualizas desde un marketplace, ejecuta también la orden que da el README para renovar el comando local. Cada tarea abierta necesita `commission_path`, porque un encargo puesto solo en `sources` ya no cuenta. `doctor` ahora sale con 1 cuando falta algo o está desactualizado, y un script tuyo que use ese código puede recibirlo.

Basta un proveedor para terminar una operación: puede verificar otro agente del mismo programa, y el agente que hizo el trabajo no lo verifica. Una entrega que deja sin responder un criterio numerado vuelve una vez; si aun así falta una respuesta, queda rechazada hasta que alguien lance la tarea de nuevo. La primera operación de un proyecto nace en `OPERACIONES.md`, donde el kit frena una edición a mano; la que una versión anterior dejó en `FASES.md` se nota pero no se frena hasta que `operation migrate` la muda.

Las guardias hacen que el trabajo delegado sea honesto y se pueda reconstruir. No son una frontera de seguridad: corren con tu usuario, y otro programa que lee o escribe archivos por su cuenta no lo ve ninguna. En Claude Code, un lanzamiento que la guardia frena lleva la etiqueta «hook error», que es del programa. El README nombra los demás límites, y el [CHANGELOG](../CHANGELOG.md) trae todos los cambios.
