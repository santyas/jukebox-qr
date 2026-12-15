type PinView = { pin: string; pinGeneration: number }

/**
 * Qué PIN mostrar entre el que está en pantalla y uno que llega (de un poll o
 * de la respuesta de "Generar PIN nuevo"): siempre el de la rotación más nueva.
 * El orden en que llegan las respuestas no dice cuál es más reciente en Redis;
 * el número de rotación sí.
 */
export function mergePin<T extends PinView>(shown: T, incoming: PinView): T {
  return incoming.pinGeneration >= shown.pinGeneration
    ? { ...shown, pin: incoming.pin, pinGeneration: incoming.pinGeneration }
    : shown
}
