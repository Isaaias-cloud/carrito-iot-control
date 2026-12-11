import { createVehicleEvent, VEHICLE_EVENTS } from './integration-contracts.js';

function eventName(message) {
  return String(message?.event ?? message?.type ?? message?.tipo ?? '').trim();
}

function vehicleIdOf(message) {
  const value = message?.id_vehiculo ?? message?.vehicleId ?? message?.idVehiculo ?? message?.vehiculo?.id_vehiculo;
  return value === undefined || value === null ? null : Number(value);
}

/** Distribuidor sobre la VehicleSession existente; nunca abre WSS propio. */
export class EventBus {
  constructor({ vehicleSession, sessionContext, onSubscriberError } = {}) {
    this.vehicleSession = vehicleSession;
    this.sessionContext = sessionContext;
    this.onSubscriberError = onSubscriberError;
    this.listeners = new Map();
    this.listeners.set('*', new Set());
    for (const name of VEHICLE_EVENTS) this.listeners.set(name, new Set());
    this.vehicleUnsubscribe = null;
    this.contextUnsubscribe = null;
    this.started = false;
    this.connectionGeneration = 0;
    this.sessionGeneration = sessionContext?.getGeneration?.() ?? 0;
    this.lastSubscriberError = null;
  }

  start() {
    if (this.started) return;
    if (!this.vehicleSession?.subscribe) throw new Error('EventBus requiere una VehicleSession.');
    this.started = true;
    this.vehicleUnsubscribe = this.vehicleSession.subscribe({
      onStateChange: (state) => this.handleState(state),
      onMessage: (message, metadata) => this.handleMessage(message, metadata),
      onError: (error) => {
        this.emit('error', { event: 'error', payload: error, vehicleId: null });
        this.emit('connectivity_changed', { event: 'connectivity_changed', payload: error, vehicleId: null });
      },
    });
    if (this.sessionContext?.subscribe) {
      this.contextUnsubscribe = this.sessionContext.subscribe((event) => {
        this.sessionGeneration = event.snapshot.generation;
        if (event.type === 'vehicle_changed') this.connectionGeneration = 0;
        if (event.type === 'logout' || event.type === 'invalidated') this.emit(event.type, { payload: event, vehicleId: null });
      });
    }
  }

  subscribe(name, listener) {
    if (name && typeof name === 'object') {
      const options = name;
      const unsubscribers = [];
      if (options.onStateChange) unsubscribers.push(this.subscribe('connectivity_changed', (event) => options.onStateChange(event.payload)));
      if (options.onMessage) unsubscribers.push(this.subscribe('*', (event) => {
        if (event.event !== 'connectivity_changed' && event.payload) options.onMessage(event.payload, {
          generation: event.connectionGeneration,
          sessionGeneration: event.sessionGeneration,
        });
      }));
      if (options.onError) unsubscribers.push(this.subscribe('error', (event) => options.onError(event.payload)));
      return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
    }
    if (typeof name === 'function') {
      listener = name;
      name = '*';
    }
    if (typeof listener !== 'function') throw new Error('El listener WSS debe ser una función.');
    const key = name || '*';
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key).add(listener);
    return () => this.listeners.get(key)?.delete(listener);
  }

  on(name, listener) { return this.subscribe(name, listener); }

  emit(name, event) {
    const recipients = new Set([...(this.listeners.get(name) || []), ...(this.listeners.get('*') || [])]);
    for (const listener of recipients) {
      try { listener(event); } catch (error) {
        this.lastSubscriberError = error;
        this.onSubscriberError?.(error, name, event);
      }
    }
  }

  handleState(state = {}) {
    if (Number.isInteger(state.generation)) this.connectionGeneration = state.generation;
    if (this.sessionContext?.setConnectivity) {
      const wss = state.state === 'online' ? 'online' : state.state === 'connecting' ? 'connecting' : 'disconnected';
      this.sessionContext.setConnectivity({ wss, generation: this.connectionGeneration });
    }
    this.emit('connectivity_changed', {
      event: 'connectivity_changed',
      vehicleId: this.sessionContext?.getSelectedVehicleId?.() ?? null,
      sessionGeneration: this.sessionGeneration,
      connectionGeneration: this.connectionGeneration,
      payload: state,
    });
  }

  handleMessage(message, metadata = {}) {
    const name = eventName(message);
    if (!name) return;
    const selectedVehicleId = this.sessionContext?.getSelectedVehicleId?.() ?? null;
    const vehicleId = vehicleIdOf(message);
    if (selectedVehicleId !== null && vehicleId !== null && Number(selectedVehicleId) !== vehicleId) return;
    const connectionGeneration = Number.isInteger(metadata.generation)
      ? metadata.generation
      : this.connectionGeneration;
    if (Number.isInteger(metadata.generation) && this.connectionGeneration && metadata.generation !== this.connectionGeneration) return;
    const event = createVehicleEvent({
      event: name,
      vehicleId,
      sessionGeneration: this.sessionGeneration,
      connectionGeneration,
      payload: message,
    });
    if (name === 'device_connected' || name === 'device_ready' || name === 'device_disconnected') {
      const device = name === 'device_disconnected' ? 'offline' : 'online';
      this.sessionContext?.setConnectivity?.({ device });
    }
    this.emit(name, event);
  }

  subscriptionCount(name = '*') { return this.listeners.get(name)?.size || 0; }

  dispose() {
    this.vehicleUnsubscribe?.();
    this.contextUnsubscribe?.();
    this.vehicleUnsubscribe = null;
    this.contextUnsubscribe = null;
    this.started = false;
    for (const listeners of this.listeners.values()) listeners.clear();
  }
}
