/** Aviso que ve el pasajero debajo de los controles. */
export type Feedback = { tone: "ok" | "error"; text: string }

/**
 * Cuánto dura un aviso en pantalla. Las confirmaciones se van solas; los
 * errores quedan hasta la próxima acción, porque piden que el pasajero haga
 * algo (esperar, revisar la conexión).
 */
export function feedbackDurationMs(feedback: Feedback): number | null {
  return feedback.tone === "ok" ? 3000 : null
}

/** Confirmación de un salto de tema: dice lo que ya pasó, no lo que viene. */
export function skippedText(direction: "next" | "previous"): string {
  return direction === "next"
    ? "Listo, pasamos al tema siguiente."
    : "Listo, volvimos al tema anterior."
}

export function playedText(playlistName: string): string {
  return `¡Listo! Ahora suena ${playlistName}.`
}
