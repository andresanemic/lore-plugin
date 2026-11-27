#!/usr/bin/env bash
# Lanza un encargo de la campaña Garden en Codex, desprendido, y comprueba la señal de vida.
# Uso: lanzar.sh <carpeta> <encargo.md> <modelo> <esfuerzo> <tope_segundos> <log> <archivo_senal>
# Ejemplo: lanzar.sh e01-fixture encargo-correccion-c.md gpt-6-luna high 3900 run-c.log salida/00-leido-c.txt
# Corrige el error del 2026-11-26: la ruta del encargo se arma con cygpath sobre el archivo, nunca con «\\$var».
# Corre Bots §53: la señal de vida es el archivo que nombra el encargo, con su título; otro archivo no cuenta.
set -euo pipefail
BASE="$(cd "$(dirname "$0")" && pwd)"
DIR="$1"; ENC="$2"; MODELO="$3"; ESF="$4"; TOPE="$5"; LOG="$6"; SENAL="$7"
CARPETA="$BASE/$DIR"
[ -f "$CARPETA/$ENC" ] || { echo "NO EXISTE el encargo $CARPETA/$ENC"; exit 2; }
ENC_WIN="$(cygpath -w "$CARPETA/$ENC")"
DIR_WIN="$(cygpath -w "$CARPETA")"
TITULO="$(head -1 "$CARPETA/$ENC" | sed 's/^# *//')"
rm -f "$CARPETA/$SENAL"
mkdir -p "$(dirname "$CARPETA/$SENAL")"
PROMPT="Lee ${ENC_WIN} y ejecútalo completo, respetando cada regla. Escribe solo donde el encargo lo permite."
# Con RED=1 en el entorno, el sandbox permite red (para encargos que leen fuentes públicas).
EXTRA=()
if [ "${RED:-0}" = "1" ]; then EXTRA=(-c "sandbox_workspace_write.network_access=true"); fi
( cd "$CARPETA" && nohup timeout "$TOPE" codex exec -m "$MODELO" -c "model_reasoning_effort=\"$ESF\"" "${EXTRA[@]}" -s workspace-write -C "$DIR_WIN" --skip-git-repo-check "$PROMPT" > "$LOG" 2>&1 < /dev/null & )
sleep 3
PID="$(ps -ef | grep -v grep | grep 'timeout' | grep -F "$ENC_WIN" | awk 'NR==1{print $2}' || true)"
echo "lanzado $DIR/$ENC pid=${PID:-desconocido}"
echo "prompt: $PROMPT"
# Espera la señal de vida hasta 4 minutos y comprueba que trae el título del encargo.
for i in $(seq 1 48); do
  if [ -s "$CARPETA/$SENAL" ]; then
    if grep -qF "${TITULO:0:40}" "$CARPETA/$SENAL"; then echo "SEÑAL OK: $SENAL"; exit 0; fi
    echo "SEÑAL CON OTRO TÍTULO en $SENAL:"; head -1 "$CARPETA/$SENAL"; exit 3
  fi
  if grep -q 'usage limit' "$CARPETA/$LOG" 2>/dev/null; then echo "CUPO AGOTADO:"; grep -m1 'usage limit' "$CARPETA/$LOG" | cut -c1-200; exit 4; fi
  sleep 5
done
echo "SIN SEÑAL DE VIDA en 4 minutos ($SENAL)"; exit 5
