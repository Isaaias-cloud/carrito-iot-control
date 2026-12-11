import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthSession } from '../assets/js/auth-session.js';
import { CatalogAdapter } from '../assets/js/catalog-adapter.js';
import { ControlBroker, ControlBrokerError } from '../assets/js/control-broker.js';
import { EventBus } from '../assets/js/event-bus.js';
import { ModalityError, ModalityManager } from '../assets/js/modality-manager.js';
import { SessionContext } from '../assets/js/session-context.js';

const catalog = [
  { id_comando: 10, codigo: 0, nombre: 'DETENER' },
  { id_comando: 11, codigo: 1, nombre: 'AVANZAR' },
  { id_comando: 12, codigo: 2, nombre: 'GIRAR_IZQUIERDA' },
  { id_comando: 13, codigo: 3, nombre: 'RETROCEDER' },
];

function storageMock() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function createContext({ wss = 'online', device = 'offline' } = {}) {
  const auth = new AuthSession({ storage: storageMock() });
  auth.setTokens({ access_token: 'opaque-access', refresh_token: 'opaque-refresh', expires_in: 300 });
  const vehicleSession = {
    disconnectCalls: 0,
    subscribe: () => () => {},
    disconnect() { this.disconnectCalls += 1; },
  };
  const api = { request: async () => ({}) };
  const context = new SessionContext({ authSession: auth, api, vehicleSession });
  context.setProfile({ id_usuario: 1, nombre: 'Prueba', roles: ['USUARIO'] });
  context.setSelectedVehicle(1);
  context.setConnectivity({ wss, device });
  return { auth, api, vehicleSession, context };
}

test('SessionContext no expone tokens y serializa renovaciones concurrentes', async () => {
  const auth = new AuthSession({ storage: storageMock() });
  auth.setTokens({ access_token: 'a', refresh_token: 'r', expires_in: 300 });
  let refreshCalls = 0;
  let release;
  const api = {
    request: async () => {
      refreshCalls += 1;
      await new Promise((resolve) => { release = resolve; });
      return { access_token: 'new-a', refresh_token: 'new-r', expires_in: 300 };
    },
  };
  const first = auth.refresh(api);
  const second = auth.refresh(api);
  release();
  await Promise.all([first, second]);
  assert.equal(refreshCalls, 1);

  const { context } = createContext();
  const snapshot = context.snapshot();
  assert.equal(snapshot.user.nombre, 'Prueba');
  assert.equal('access_token' in snapshot, false);
  assert.equal('refresh_token' in snapshot, false);
});

test('logout o cambio de sesión invalidan respuestas tardías de refresh', async () => {
  const auth = new AuthSession({ storage: storageMock() });
  auth.setTokens({ access_token: 'a', refresh_token: 'r', expires_in: 300 });
  let release;
  const api = { request: () => new Promise((resolve) => { release = resolve; }) };
  const refreshing = auth.refresh(api);
  auth.clear({ silent: true });
  release({ access_token: 'late-a', refresh_token: 'late-r', expires_in: 300 });
  await assert.rejects(refreshing, /sesión cambió/i);
  assert.equal(auth.isAuthenticated(), false);
});

test('CatalogAdapter resuelve por ID/código y no comparte mapas mutables', () => {
  const adapter = new CatalogAdapter(catalog);
  const snapshot = adapter.snapshot();
  assert.equal(adapter.resolveById(11).name, 'AVANZAR');
  assert.equal(adapter.resolveByCode(2).id, 12);
  assert.equal(adapter.resolveByName('detener').id, 10);
  assert.notEqual(snapshot.byId, adapter.byId);
  snapshot.byId.clear();
  assert.equal(adapter.resolveById(11).id, 11);

  const ambiguous = new CatalogAdapter([
    { id_comando: 1, codigo: 8, nombre: 'UNO' },
    { id_comando: 2, codigo: 8, nombre: 'DOS' },
  ]);
  assert.equal(ambiguous.resolveByCode(8), null);
  assert.equal(ambiguous.resolve({ code: 8 }), null);
});

test('EventBus usa una sola suscripción, filtra vehículo/generación y aísla listeners', () => {
  let transportSubscription = 0;
  let transportHandlers;
  const vehicleSession = {
    subscribe: (handlers) => {
      transportSubscription += 1;
      transportHandlers = handlers;
      return () => {};
    },
  };
  const { context } = createContext();
  const bus = new EventBus({ vehicleSession, sessionContext: context });
  bus.start();
  bus.start();
  assert.equal(transportSubscription, 1);
  let received = 0;
  bus.subscribe('nuevo_movimiento', () => { received += 1; });
  bus.subscribe('nuevo_movimiento', () => { throw new Error('listener aislado'); });
  bus.subscribe('nuevo_movimiento', () => { received += 10; });
  transportHandlers.onStateChange({ state: 'online', generation: 2 });
  transportHandlers.onMessage({ event: 'nuevo_movimiento', id_vehiculo: 99, id_comando: 11 }, { generation: 2 });
  transportHandlers.onMessage({ event: 'nuevo_movimiento', id_vehiculo: 1, id_comando: 11 }, { generation: 1 });
  transportHandlers.onMessage({ event: 'nuevo_movimiento', id_vehiculo: 1, id_comando: 11 }, { generation: 2 });
  assert.equal(received, 11);
  assert.equal(bus.subscriptionCount('nuevo_movimiento'), 3);
  bus.dispose();
});

test('EventBus conserva la ruta de errores WSS para consumidores compatibles', () => {
  let received = 0;
  let transportHandlers;
  const vehicleSession = {
    subscribe: (handlers) => { transportHandlers = handlers; return () => {}; },
  };
  const { context } = createContext();
  const bus = new EventBus({ vehicleSession, sessionContext: context });
  bus.start();
  bus.subscribe({ onError: () => { received += 1; } });
  transportHandlers.onError(new Error('fallo simulado'));
  assert.equal(received, 1);
  bus.dispose();
});

test('ControlBroker conserva origen, payload, publicación sin ESP y distingue estado físico', async () => {
  const { context } = createContext({ device: 'offline' });
  const adapter = new CatalogAdapter(catalog);
  const calls = [];
  const broker = new ControlBroker({
    sessionContext: context,
    catalogAdapter: adapter,
    publisher: async (payload) => {
      calls.push(payload);
      return { id_comando: payload.command.id, entregado: false };
    },
  });
  const result = await broker.publish({ source: 'VISION', vehicleId: 1, code: 1 });
  assert.equal(result.status, 'PUBLISHED');
  assert.equal(result.published, true);
  assert.equal(result.delivered, false);
  assert.equal(result.physicalExecutionConfirmed, false);
  assert.equal(calls[0].origin, 'MANUAL');
  assert.equal(calls[0].deviceConnected, false);
  await assert.rejects(
    broker.publish({ source: 'VOZ', vehicleId: 1, code: 999 }),
    (error) => error instanceof ControlBrokerError && error.code === 'COMMAND_UNAVAILABLE',
  );
  await assert.rejects(
    broker.renew({ source: 'MANUAL', vehicleId: 1, code: 1 }),
    (error) => error instanceof ControlBrokerError && error.code === 'EXECUTION_ID_REQUIRED',
  );
});

test('DETENER cancela una operación pendiente y publica el comando de paro', async () => {
  const { context } = createContext();
  const adapter = new CatalogAdapter(catalog);
  const calls = [];
  const publisher = ({ command, signal }) => new Promise((resolve, reject) => {
    calls.push(command.id);
    const abort = () => reject(new DOMException('cancelled', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    if (command.id === 10) resolve({ id_comando: 10, entregado: true });
  });
  const broker = new ControlBroker({ sessionContext: context, catalogAdapter: adapter, publisher });
  const pending = broker.publish({ source: 'MANUAL', vehicleId: 1, commandId: 11 });
  const stopped = broker.stop({ vehicleId: 1, reason: 'manual_stop' });
  await assert.rejects(pending, (error) => error.code === 'CANCELLED');
  const result = await stopped;
  assert.equal(result.command.id, 10);
  assert.deepEqual(calls, [11, 10]);
});

test('DETENER mantiene prioridad aunque otra modalidad esté activa', async () => {
  const { context } = createContext();
  const adapter = new CatalogAdapter(catalog);
  const modalityManager = new ModalityManager();
  modalityManager.register('VISION');
  modalityManager.register('MANUAL');
  await modalityManager.activate('VISION');
  const broker = new ControlBroker({
    sessionContext: context,
    catalogAdapter: adapter,
    modalityManager,
    publisher: async ({ command }) => ({ id_comando: command.id, entregado: false }),
  });
  const result = await broker.stop({ vehicleId: 1, source: 'MANUAL' });
  assert.equal(result.command.id, 10);
});

test('DETENER concurrente absorbe la cancelación esperada sin promesa rechazada', async () => {
  const adapter = new CatalogAdapter(catalog);
  const context = createContext().context;
  let release;
  let secondStartedResolve;
  const secondStarted = new Promise((resolve) => { secondStartedResolve = resolve; });
  let stopPublishes = 0;
  const publisher = async ({ command }) => {
    if (command.codigo === 0 && stopPublishes++ === 0) await new Promise((resolve) => { release = resolve; });
    else if (command.codigo === 0) secondStartedResolve();
    return { entregado: true };
  };
  const broker = new ControlBroker({ sessionContext: context, catalogAdapter: adapter, publisher });
  const first = broker.stop({ vehicleId: 1, source: 'VOZ' });
  await new Promise((resolve) => setImmediate(resolve));
  const second = broker.stop({ vehicleId: 1, source: 'MANUAL' });
  await secondStarted;
  release();
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(firstResult.cancelled, true);
  assert.equal(secondResult.published, true);
});

test('cambio de vehículo descarta una respuesta REST tardía', async () => {
  const { context } = createContext();
  const adapter = new CatalogAdapter(catalog);
  let release;
  const broker = new ControlBroker({
    sessionContext: context,
    catalogAdapter: adapter,
    publisher: () => new Promise((resolve) => { release = resolve; }),
  });
  const pending = broker.publish({ source: 'MANUAL', vehicleId: 1, commandId: 11 });
  context.setSelectedVehicle(2);
  release({ id_comando: 11, entregado: true });
  const result = await pending;
  assert.equal(result.status, 'STALE');
  assert.equal(result.published, false);
});

test('ModalityManager garantiza exclusividad, preempción manual y lifecycle seguro', async () => {
  const log = [];
  const manager = new ModalityManager();
  for (const source of ['VISION', 'VOZ', 'MANUAL', 'DEMO']) {
    manager.register(source, {
      activate: () => log.push(`${source}:activate`),
      deactivate: ({ reason }) => log.push(`${source}:deactivate:${reason}`),
    });
  }
  await manager.activate('VISION');
  assert.throws(() => manager.assertCanPublish('VOZ'), (error) => error instanceof ModalityError && error.code === 'MODALITY_BUSY');
  await manager.activate('MANUAL');
  assert.equal(manager.getState().active, 'MANUAL');
  await manager.stop('detener');
  assert.equal(manager.getState().active, 'IDLE');
  assert.deepEqual(log.slice(0, 4), ['VISION:activate', 'VISION:deactivate:preempted', 'MANUAL:activate', 'MANUAL:deactivate:detener']);
});
