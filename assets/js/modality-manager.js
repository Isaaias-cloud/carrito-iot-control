import { CONTROL_SOURCES, IntegrationContractError, MODALITIES, validateModuleLifecycle } from './integration-contracts.js';

export class ModalityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ModalityError';
    this.code = code;
  }
}

/** Árbitro local: serializa lifecycle y evita que un módulo se desactive a sí mismo. */
export class ModalityManager {
  constructor({ onTransition, onCriticalStop } = {}) {
    this.modules = new Map();
    this.active = 'IDLE';
    this.transitioning = false;
    this.onTransition = onTransition;
    this.onCriticalStop = onCriticalStop;
    this.transitionTail = Promise.resolve();
    this.transitionGeneration = 0;
    this.pendingStop = null;
    this.lifecycleSource = null;
  }

  register(source, lifecycle = {}) {
    if (!CONTROL_SOURCES.includes(source)) throw new IntegrationContractError('INVALID_SOURCE', 'La modalidad no está autorizada.');
    validateModuleLifecycle(lifecycle, source);
    if (this.modules.has(source)) throw new ModalityError('DUPLICATE_MODALITY', `La modalidad ${source} ya está registrada.`);
    this.modules.set(source, lifecycle);
    return () => this.unregister(source);
  }

  unregister(source) {
    if (this.active === source) throw new ModalityError('ACTIVE_MODALITY', 'No se puede retirar una modalidad activa.');
    return this.modules.delete(source);
  }

  getState() { return Object.freeze({ active: this.active, transitioning: this.transitioning }); }

  assertCanPublish(source) {
    if (!CONTROL_SOURCES.includes(source)) throw new ModalityError('INVALID_SOURCE', 'La modalidad no está autorizada.');
    if (this.active !== 'IDLE' && this.active !== source && source !== 'MANUAL') {
      throw new ModalityError('MODALITY_BUSY', `La modalidad ${this.active} ya está ejecutando control.`);
    }
    return true;
  }

  enqueue(operation) {
    const run = this.transitionTail.then(operation, operation);
    this.transitionTail = run.catch(() => {});
    return run;
  }

  async activate(source, context = {}) {
    if (!MODALITIES.includes(source) || source === 'IDLE') throw new ModalityError('INVALID_MODALITY', 'La modalidad no es válida.');
    return this.enqueue(async () => {
      if (this.active === source) return this.getState();
      const previous = this.active;
      const generation = ++this.transitionGeneration;
      this.transitioning = true;
      const module = this.modules.get(source);
      try {
        if (this.active !== 'IDLE') await this.deactivateNow(this.active, 'preempted');
        if (module?.activate) await module.activate({ ...context, fromManager: true, transitionGeneration: generation });
        this.active = source;
        this.onTransition?.({ from: previous, to: source, reason: 'activate' });
        return this.getState();
      } catch (error) {
        this.active = 'IDLE';
        try { await module?.deactivate?.({ reason: 'activation_failed', fromManager: true }); } catch { /* estado seguro aunque libere parcialmente */ }
        throw error;
      } finally {
        this.transitioning = false;
      }
    });
  }

  async deactivateNow(source, reason = 'deactivate') {
    if (source === 'IDLE' || this.active !== source) return false;
    const module = this.modules.get(source);
    // Invalidar primero: cualquier callback tardío observa IDLE y no puede publicar.
    this.active = 'IDLE';
    ++this.transitionGeneration;
    const previousLifecycleSource = this.lifecycleSource;
    this.lifecycleSource = source;
    try {
      await module?.deactivate?.({ reason, fromManager: true, transitionGeneration: this.transitionGeneration });
    } finally {
      this.lifecycleSource = previousLifecycleSource;
      this.onTransition?.({ from: source, to: 'IDLE', reason });
    }
    return true;
  }

  async deactivate(source = this.active, reason = 'deactivate', options = {}) {
    if (source === 'IDLE') return false;
    if (this.lifecycleSource === source) return false;
    return this.enqueue(async () => {
      if (this.active !== source) return false;
      if (options.skipModule) {
        this.active = 'IDLE';
        ++this.transitionGeneration;
        this.onTransition?.({ from: source, to: 'IDLE', reason });
        return true;
      }
      this.transitioning = true;
      try { return await this.deactivateNow(source, reason); }
      finally { this.transitioning = false; }
    });
  }

  async stop(reason = 'stop') {
    const request = { reason, handled: false, notified: false };
    this.pendingStop = request;
    // La señal crítica no espera a que termine una activación pendiente.
    // La limpieza de recursos sigue serializada en la cola de lifecycle.
    try {
      this.onCriticalStop?.({ reason });
    } catch { /* DETENER no debe quedar bloqueado por un listener externo. */ }
    request.notified = true;
    return this.enqueue(async () => {
      if (request.handled) return this.getState();
      if (this.pendingStop === request) this.pendingStop = null;
      this.transitioning = true;
      try {
        if (this.active !== 'IDLE') await this.deactivateNow(this.active, reason);
        request.handled = true;
        return this.getState();
      } finally {
        this.transitioning = false;
      }
    });
  }

  async dispose() {
    return this.enqueue(async () => {
      this.transitioning = true;
      try {
        if (this.active !== 'IDLE') await this.deactivateNow(this.active, 'dispose');
        for (const module of this.modules.values()) await module.dispose?.();
        this.modules.clear();
      } finally {
        this.transitioning = false;
      }
    });
  }
}
