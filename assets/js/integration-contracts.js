/**
 * Contratos públicos de la futura integración modular.
 * Este archivo no conoce UI, transporte ni credenciales.
 */

export const CONTROL_SOURCES = Object.freeze(['MANUAL', 'VISION', 'MOTION', 'VOZ', 'DEMO']);
export const MODALITIES = Object.freeze(['IDLE', ...CONTROL_SOURCES]);
export const BACKEND_ORIGINS = Object.freeze(['MANUAL', 'DEMO', 'RENOVACION_MANUAL']);
export const VEHICLE_EVENTS = Object.freeze([
  'nuevo_movimiento',
  'estado_actual',
  'device_connected',
  'device_ready',
  'device_disconnected',
  'estado_ack',
]);
export const PUBLICATION_STATES = Object.freeze(['REJECTED', 'PUBLISHED', 'DELIVERED', 'STALE']);

export class IntegrationContractError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'IntegrationContractError';
    this.code = code;
  }
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new IntegrationContractError('INVALID_IDENTIFIER', `${label} debe ser un entero positivo.`);
  }
  return number;
}

function optionalPositiveInteger(value, label) {
  if (value === undefined || value === null || value === '') return null;
  return positiveInteger(value, label);
}

function defaultBackendOrigin(source) {
  return source === 'DEMO' ? 'DEMO' : 'MANUAL';
}

/**
 * @typedef {Object} ControlIntent
 * @property {'MANUAL'|'VISION'|'VOZ'|'DEMO'} source fuente interna de control
 * @property {number} vehicleId vehículo al que pertenece la intención
 * @property {number|null} commandId ID real del catálogo, si ya se conoce
 * @property {number|string|null} code código semántico del catálogo
 * @property {string} origin origen aceptado por el backend actual
 * @property {boolean} stop solicitud prioritaria de DETENER
 * @property {number} createdAt timestamp de creación
 * @property {number} maxAgeMs vigencia máxima local
 */

export function createControlIntent(input = {}) {
  const source = String(input.source || '').toUpperCase();
  if (!CONTROL_SOURCES.includes(source)) {
    throw new IntegrationContractError('INVALID_SOURCE', 'La fuente de control no está autorizada.');
  }
  const vehicleId = positiveInteger(input.vehicleId ?? input.id_vehiculo, 'El vehículo');
  const commandId = optionalPositiveInteger(input.commandId ?? input.id_comando, 'El comando');
  const code = input.code ?? input.codigo ?? null;
  const stop = input.stop === true;
  if (!stop && commandId === null && (code === null || code === undefined || code === '')) {
    throw new IntegrationContractError('COMMAND_REQUIRED', 'La intención requiere un ID, código o DETENER.');
  }
  const origin = String(input.origin || defaultBackendOrigin(source)).toUpperCase();
  if (!BACKEND_ORIGINS.includes(origin)) {
    throw new IntegrationContractError('INVALID_BACKEND_ORIGIN', 'El origen no es compatible con el backend actual.');
  }
  const createdAt = Number(input.createdAt ?? Date.now());
  const maxAgeMs = Number(input.maxAgeMs ?? 5000);
  if (!Number.isFinite(createdAt) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) {
    throw new IntegrationContractError('INVALID_EXPIRY', 'La vigencia de la intención no es válida.');
  }
  return Object.freeze({
    source,
    vehicleId,
    commandId,
    code,
    origin,
    executionId: typeof input.executionId === 'string' && input.executionId ? input.executionId : null,
    stop,
    reason: input.reason ? String(input.reason) : null,
    confidence: input.confidence === undefined ? null : Number(input.confidence),
    stable: input.stable === undefined ? null : Boolean(input.stable),
    createdAt,
    maxAgeMs,
  });
}

/** @typedef {'unknown'|'online'|'offline'|'connecting'} ConnectionStatus */

export function createConnectivityState(input = {}) {
  return Object.freeze({
    api: input.api || 'unknown',
    wss: input.wss || 'disconnected',
    device: input.device || 'unknown',
    generation: Number.isInteger(input.generation) ? input.generation : 0,
  });
}

/**
 * @typedef {Object} VehicleEvent
 * @property {string} event
 * @property {number|null} vehicleId
 * @property {number} sessionGeneration
 * @property {number|null} connectionGeneration
 * @property {Object} payload evento original sin mutación
 */
export function createVehicleEvent(input = {}) {
  const event = String(input.event || '').trim();
  if (!event) throw new IntegrationContractError('EVENT_REQUIRED', 'El evento WSS requiere nombre.');
  const vehicleId = input.vehicleId === null || input.vehicleId === undefined
    ? null
    : positiveInteger(input.vehicleId, 'El vehículo del evento');
  return Object.freeze({
    event,
    vehicleId,
    sessionGeneration: Number.isInteger(input.sessionGeneration) ? input.sessionGeneration : 0,
    connectionGeneration: Number.isInteger(input.connectionGeneration) ? input.connectionGeneration : null,
    receivedAt: Number(input.receivedAt ?? Date.now()),
    payload: input.payload && typeof input.payload === 'object' ? input.payload : {},
  });
}

/**
 * Resultado deliberadamente separado de la ejecución física del dispositivo.
 * Una respuesta REST exitosa nunca confirma ACK ni ejecución física.
 */
export function createPublicationResult({ intent, command, response, stale = false } = {}) {
  const delivered = response?.entregado !== false;
  const status = stale ? 'STALE' : delivered ? 'DELIVERED' : 'PUBLISHED';
  return Object.freeze({
    status,
    published: !stale,
    delivered: !stale && delivered,
    ackReceived: false,
    physicalExecutionConfirmed: false,
    intent,
    command,
    response,
  });
}

export function createRejectedResult({ intent = null, reason, error = null } = {}) {
  return Object.freeze({
    status: 'REJECTED',
    published: false,
    delivered: false,
    ackReceived: false,
    physicalExecutionConfirmed: false,
    intent,
    reason,
    error,
  });
}

/**
 * @typedef {Object} ModuleLifecycle
 * @property {Function} [mount]
 * @property {Function} [activate]
 * @property {Function} [deactivate]
 * @property {Function} [dispose]
 */
export function validateModuleLifecycle(module, label = 'Módulo') {
  if (!module || typeof module !== 'object') {
    throw new IntegrationContractError('INVALID_MODULE', `${label} no es un módulo válido.`);
  }
  for (const method of ['mount', 'activate', 'deactivate', 'dispose']) {
    if (module[method] !== undefined && typeof module[method] !== 'function') {
      throw new IntegrationContractError('INVALID_LIFECYCLE', `${label}.${method} debe ser una función.`);
    }
  }
  return module;
}
