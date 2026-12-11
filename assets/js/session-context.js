import { createConnectivityState, IntegrationContractError } from './integration-contracts.js';

function cloneProfile(profile) {
  if (!profile || typeof profile !== 'object') return null;
  return Object.freeze({
    ...profile,
    roles: Array.isArray(profile.roles) ? Object.freeze([...profile.roles]) : Object.freeze([]),
  });
}

/**
 * Fachada de sesión. No copia tokens ni crea almacenamiento propio.
 * AuthSession, RestClient y VehicleSession siguen siendo los dueños reales.
 */
export class SessionContext {
  constructor({ authSession, api, vehicleSession } = {}) {
    if (!authSession || !api || !vehicleSession) {
      throw new IntegrationContractError('SESSION_SERVICES_REQUIRED', 'SessionContext requiere AuthSession, RestClient y VehicleSession.');
    }
    this.authSession = authSession;
    this.api = api;
    this.vehicleSession = vehicleSession;
    this.profile = cloneProfile(authSession.profile);
    this.selectedVehicleId = null;
    this.catalog = null;
    this.connectivity = createConnectivityState();
    this.generation = 0;
    this.listeners = new Set();
    this.disposed = false;
    this.handleAuthChange = () => this.emit('session_changed');
    this.handleProfile = (event) => {
      this.profile = cloneProfile(event.detail);
      this.emit('profile_changed');
    };
    this.handleExpired = () => this.invalidate('session_expired');
    authSession.addEventListener?.('change', this.handleAuthChange);
    authSession.addEventListener?.('profile', this.handleProfile);
    authSession.addEventListener?.('expired', this.handleExpired);
  }

  subscribe(listener) {
    if (typeof listener !== 'function') throw new IntegrationContractError('INVALID_LISTENER', 'El listener de sesión debe ser una función.');
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(type, detail = {}) {
    const event = Object.freeze({ type, ...detail, snapshot: this.snapshot() });
    for (const listener of [...this.listeners]) {
      try { listener(event); } catch { /* Un consumidor no rompe la sesión central. */ }
    }
    return event;
  }

  snapshot() {
    return Object.freeze({
      user: this.profile,
      roles: Object.freeze([...(this.profile?.roles || [])]),
      authenticated: Boolean(this.authSession.isAuthenticated?.()),
      guest: Boolean(this.authSession.isGuest?.()),
      selectedVehicleId: this.selectedVehicleId,
      catalog: this.catalog,
      connectivity: this.connectivity,
      generation: this.generation,
    });
  }

  getUser() { return this.profile; }
  getRoles() { return [...(this.profile?.roles || [])]; }
  isAuthenticated() { return Boolean(this.authSession.isAuthenticated?.()); }
  isGuest() { return Boolean(this.authSession.isGuest?.()); }
  getSelectedVehicleId() { return this.selectedVehicleId; }
  getCatalog() { return this.catalog; }
  getConnectivity() { return this.connectivity; }
  getGeneration() { return this.generation; }
  getRestClient() { return this.api; }
  getVehicleSession() { return this.vehicleSession; }

  setProfile(profile) {
    this.profile = cloneProfile(profile);
    this.emit('profile_changed');
  }

  setCatalog(catalog) {
    this.catalog = catalog || null;
    this.emit('catalog_changed');
  }

  setConnectivity(partial = {}) {
    this.connectivity = createConnectivityState({ ...this.connectivity, ...partial });
    this.emit('connectivity_changed');
  }

  setSelectedVehicle(vehicleId, { catalog = this.catalog } = {}) {
    const next = vehicleId === null || vehicleId === undefined || vehicleId === '' ? null : Number(vehicleId);
    if (next !== null && (!Number.isInteger(next) || next <= 0)) {
      throw new IntegrationContractError('INVALID_VEHICLE', 'El vehículo seleccionado no es válido.');
    }
    const changed = this.selectedVehicleId !== next;
    this.selectedVehicleId = next;
    this.catalog = catalog || null;
    if (changed) {
      this.generation += 1;
      this.emit('vehicle_changed');
    } else this.emit('catalog_changed');
    return this.generation;
  }

  createOperationGuard({ vehicleId = this.selectedVehicleId, generation = this.generation } = {}) {
    return Object.freeze({
      generation,
      vehicleId,
      isCurrent: () => !this.disposed
        && generation === this.generation
        && Number(vehicleId) === Number(this.selectedVehicleId),
      assertCurrent: () => {
        if (generation !== this.generation || Number(vehicleId) !== Number(this.selectedVehicleId) || this.disposed) {
          throw new IntegrationContractError('STALE_OPERATION', 'La operación pertenece a una sesión o vehículo anterior.');
        }
      },
    });
  }

  invalidate(reason = 'invalidated') {
    this.generation += 1;
    this.emit('invalidated', { reason });
    return this.generation;
  }

  async logout() {
    this.invalidate('logout');
    this.vehicleSession.disconnect?.();
    try {
      await this.authSession.logout(this.api);
    } finally {
      this.emit('logout');
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.authSession.removeEventListener?.('change', this.handleAuthChange);
    this.authSession.removeEventListener?.('profile', this.handleProfile);
    this.authSession.removeEventListener?.('expired', this.handleExpired);
    this.listeners.clear();
  }
}
