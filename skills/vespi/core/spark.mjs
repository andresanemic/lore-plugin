// La chispa de salida: una frase corta con la que quien hizo la tarea deja lo que vio y no cabía en el informe.
export const SPARK_MAX_WORDS = 20;

/** null si la frase sirve; si no, qué regla rompe y cuántas palabras trae. */
export function sparkProblem(text) {
  const words = typeof text === "string" && text.trim() ? text.trim().split(/\s+/).length : 0;
  if (words === 0) return { rule: "empty", words };
  if (words > SPARK_MAX_WORDS) return { rule: "words", words };
  if (/\p{Extended_Pictographic}/u.test(text)) return { rule: "pictograph", words };
  return null;
}
