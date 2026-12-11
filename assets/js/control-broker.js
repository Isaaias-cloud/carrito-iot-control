import { publishManualCommand } from './manual-control-policy.js';
import {
  createControlIntent,
  createPublicationResult,
  IntegrationContractError,
} from './integration-contracts.js';

export class ControlBrokerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ControlBrokerError';
    this.code = code;
  }
}

function wssIsConnected(connectivity) {
  return connectivity?.wss === 'online' || connectivity?.wssConnected === true;
}

function deviceIsConnected(connectivity) {
  return connectivity?.device === 'online' || connectivity?.deviceConnected === true;
}

/**
 * Fachada única para intenciones futuras. El publicador por defecto es la
 * política REST existente; el broker no conoce ni modifica el protocolo.
 */
export class ControlBroker {
  constructor({ sessionContext, catalogAdapter, modalityManager = null, publisher = publishManualCommand, clock = () => Date.now() } = {}) {
    if (!sessionContext || !catalogAdapter) throw new ControlBrokerError('SERVICES_REQUIRED', 'ControlBroker requiere sesión y catálogo.');
    this.sessionContext = sessionContext;
    this.catalogAdapter = catalogAdapter;
    this.modalityManager = modalityManager;
    this.publisher = publisher;
    this.clock = clock;
    this.operations = new Map();
    this.disposed = false;
  }

  assertReady(intent) {
    if (this.disposed) throw new ControlBrokerError('DISPOSED', 'ControlBroker ya fue liberado.');
    if (!this.sessionContext.isAuthenticated()) throw new ControlBrokerError('SESSION_REQUIRED', 'La sesión no está autenticada.');
    if (this.sessionContext.getSelectedVehicleId() !== intent.vehicleId) throw new ControlBrokerError('VEHICLE_MISMATCH', 'La intención no pertenece al vehículo seleccionado.');
    const age = this.clock() - intent.createdAt;
    if (age < 0 || age > intent.maxAgeMs) throw new ControlBrokerError('INTENT_EXPIRED', 'La intención de control expiró.');
    if (!wssIsConnected(this.sessionContext.getConnectivity())) throw new ControlBrokerError('WSS_UNAVAILABLE', 'WSS no disponible; no se publicó la intención.');
    // DETENER es una orden de seguridad y debe atravesar el arbitraje para
    // cancelar cualquier modalidad activa.
    if (!intent.stop) this.modalityManager?.assertCanPublish(intent.source);
  }

  resolveCommand(intent) {
    if (intent.stop) {
      const stop = this.catalogAdapter.resolveByName('DETENER');
      if (!stop) throw new ControlBrokerError('STOP_UNAVAILABLE', 'DETENER no está disponible en el catálogo.');
      return stop;
    }
    try {
      const command = this.catalogAdapter.resolve({ commandId: intent.commandId, code: intent.code });
      if (!command) throw new ControlBrokerError('COMMAND_UNAVAILABLE', 'La intención no corresponde a un comando vigente.');
      return command;
    } catch (error) {
      if (error instanceof ControlBrokerError) throw error;
      throw new ControlBrokerError(error.code || 'COMMAND_AMBIGUOUS', error.message);
    }
  }

  cancelIncompatible(source) {
    for (const [key, operation] of this.operations) {
      if (key !== source) operation.controller.abort();
    }
  }

  async publish(input, { signal } = {}) {
    let intent;
    try { intent = createControlIntent(input); } catch (error) {
      if (error instanceof IntegrationContractError) throw new ControlBrokerError(error.code, error.message);
      throw error;
    }
    this.assertReady(intent);
    const command = this.resolveCommand(intent);
    this.cancelIncompatible(intent.source);
    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    signal?.addEventListener('abort', forwardAbort, { once: true });
    const guard = this.sessionContext.createOperationGuard({ vehicleId: intent.vehicleId });
    this.operations.set(intent.source, { controller, guard });
    try {
      const response = await this.publisher({
        api: this.sessionContext.getRestClient(),
        vehicleId: intent.vehicleId,
        command,
        deviceConnected: deviceIsConnected(this.sessionContext.getConnectivity()),
        origin: intent.origin,
        executionId: intent.executionId,
        signal: controller.signal,
        authenticated: this.sessionContext.isAuthenticated(),
        authorized: true,
        catalogAvailable: true,
        wssConnected: wssIsConnected(this.sessionContext.getConnectivity()),
      });
      if (controller.signal.aborted) throw new ControlBrokerError('CANCELLED', 'La intención fue cancelada.');
      if (!guard.isCurrent()) return createPublicationResult({ intent, command, response, stale: true });
      return createPublicationResult({ intent, command, response });
    } catch (error) {
      if (controller.signal.aborted) throw new ControlBrokerError('CANCELLED', 'La intención fue cancelada.');
      throw error;
    } finally {
      signal?.removeEventListener('abort', forwardAbort);
      if (this.operations.get(intent.source)?.controller === controller) this.operations.delete(intent.source);
    }
  }

  async renew(input, executionId) {
    if (typeof executionId !== 'string' || !executionId) throw new ControlBrokerError('EXECUTION_ID_REQUIRED', 'La renovación requiere un identificador emitido por el backend.');
    return this.publish({ ...input, executionId, origin: 'RENOVACION_MANUAL', createdAt: this.clock() });
  }

  async stop({ vehicleId = this.sessionContext.getSelectedVehicleId(), source = 'MANUAL', reason = 'stop' } = {}) {
    this.cancelAll(reason);
    try {
      return await this.publish({ source, vehicleId, stop: true, reason, origin: source === 'DEMO' ? 'DEMO' : 'MANUAL', createdAt: this.clock() });
    } catch (error) {
      // Dos rutas de seguridad pueden coincidir durante blur/visibilitychange.
      // La cancelación del STOP anterior es esperada; un fallo de transporte
      // o de autorización debe continuar propagándose al consumidor.
      if (error instanceof ControlBrokerError && error.code === 'CANCELLED') {
        return { published: false, delivered: false, cancelled: true, reason };
      }
      throw error;
    }
  }

  cancelAll() {
    for (const operation of this.operations.values()) operation.controller.abort();
    this.operations.clear();
  }

  dispose() {
    this.cancelAll('dispose');
    this.disposed = true;
  }
}
