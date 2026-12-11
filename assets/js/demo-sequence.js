/** Validación de pasos almacenados sin fabricar comandos ni tiempos. */

export function normalizeStoredDemoSteps(payload, commandIndex) {
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new Error('La DEMO seleccionada no tiene pasos almacenados.');
  }
  const seenOrders = new Set();
  return payload
    .map((step) => {
      const order = Number(step?.orden);
      const commandId = Number(step?.id_comando);
      const durationMs = Number(step?.duracion_ms);
      const pauseMs = Number(step?.pausa_ms ?? 0);
      if (!Number.isInteger(order) || order < 1 || seenOrders.has(order)) throw new Error('La DEMO contiene un orden de pasos inválido.');
      if (!Number.isInteger(commandId) || commandId <= 0) throw new Error('La DEMO contiene un ID de comando inválido.');
      if (!Number.isFinite(durationMs) || durationMs < 0 || !Number.isFinite(pauseMs) || pauseMs < 0) {
        throw new Error('La DEMO contiene una duración o pausa inválida.');
      }
      seenOrders.add(order);
      const command = commandIndex?.byId?.get(commandId);
      if (!command || command.activo === false) throw new Error(`El comando #${commandId} de la DEMO no está disponible en el catálogo autorizado.`);
      if (Number(command.codigo) === 7) throw new Error('La DEMO contiene el código 7 reservado; no se sustituirá por otra secuencia.');
      return { ...step, order, commandId, durationMs, pauseMs, command };
    })
    .sort((left, right) => left.order - right.order);
}

export function demoStepCanRenew(command) {
  return [1, 2, 3, 4, 9, 10, 12, 13].includes(Number(command?.codigo));
}
