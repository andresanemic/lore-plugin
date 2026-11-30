<a id="english"></a>

# Lore Plugin 2.6.0-rc.5 — Detect hooks awaiting renewed approval

> [README](../README.md) · [Español](#español)

Codex can retain approval of a hook's command while requiring approval of an updated plugin. The diagnostic now checks the approved plugin content as well as the command definition.

When the installed content differs, the report directs the user to review the hook in `/hooks`. Missing content approval and unreadable plugin contents are reported explicitly.

The diagnostic is tested in local fixtures, including changed contents and unsupported links. An updated installation is required, followed by review of its hooks in Codex. Runtime loading remains verified through the host.

---

<a id="español"></a>

# Lore Plugin 2.6.0-rc.5 — Detectar hooks pendientes de nueva aprobación

> [README](../README.md) · [English](#english)

Codex puede conservar la aprobación del comando de un hook y exigir aprobar el contenido actualizado del plugin. El diagnóstico ahora comprueba el contenido aprobado junto con la definición del comando.

Si el contenido instalado difiere, el informe indica que se debe revisar el hook en `/hooks`. También informa la ausencia de aprobación del contenido y los archivos que impiden comprobarlo.

La prueba del diagnóstico utiliza fixtures locales con contenido modificado y enlaces incompatibles. Se requiere actualizar la instalación y revisar sus hooks en Codex. La carga en ejecución se comprueba mediante el host.
