/** Reglas del control manual: publicación REST/WSS, no ejecución física. */

import { ENDPOINTS } from './config.js';
import { commandPayload } from './domain.js';

export class ManualControlError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ManualControlError';
    this.code = code;
  }
}

export function assertManualControlReady({ authenticated, authorized, catalogAvailable, wssConnected } = {}) {
  if (!authenticated) throw new ManualControlError('SESSION_REQUIRED', 'Inicia sesión para controlar el vehículo.');
  if (!authorized) throw new ManualControlError('VEHICLE_UNAUTHORIZED', 'No tienes autorización para este vehículo.');
  if (!catalogAvailable) throw new ManualControlError('CATALOG_UNAVAILABLE', 'El catálogo de comandos no está disponible.');
  if (!wssConnected) throw new ManualControlError('WSS_UNAVAILABLE', 'WSS no disponible; no se publicó el comando.');
  return true;
}

export function classifyCommandPublication(response) {
  const delivered = response?.entregado !== false;
  return {
    published: true,
    delivered,
    physicalExecutionConfirmed: false,
    deliveryState: delivered ? 'ENTREGADO' : 'NO_ENTREGADO',
  };
}

export function commandPublicationMessage(response, commandName = 'Comando') {
  const publication = classifyCommandPublication(response);
  if (!publication.delivered) {
    return {
      message: `${commandName} publicado. Dispositivo físico desconectado. Control virtual disponible.`,
      type: 'info',
    };
  }
  return {
    message: `${commandName} publicado y entregado al canal del vehículo. La ejecución física no se confirma desde el frontend.`,
    type: 'success',
  };
}

export async function publishManualCommand({
  api,
  vehicleId,
  command,
  deviceConnected,
  origin = 'MANUAL',
  executionId = null,
  signal,
  authenticated,
  authorized,
  catalogAvailable,
  wssConnected,
} = {}) {
  assertManualControlReady({ authenticated, authorized, catalogAvailable, wssConnected });
  return api.request(ENDPOINTS.sendCommand(vehicleId), {
    method: 'POST',
    body: commandPayload(command, deviceConnected, origin, executionId),
    signal,
  });
}
