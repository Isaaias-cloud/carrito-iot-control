import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogAdapter } from '../assets/js/catalog-adapter.js';
import { ControlBroker } from '../assets/js/control-broker.js';
import { ModalityManager } from '../assets/js/modality-manager.js';
import { createVoiceModule } from 'iot-voice-lab';

class FakeElement {
  constructor(documentRef) { this.ownerDocument = documentRef; this.parentNode = null; this.html = ''; this.nodes = new Map(); }
  set innerHTML(value) { this.html = value; }
  appendChild(child) { child.parentNode = this; return child; }
  removeChild(child) { child.parentNode = null; }
  replaceChildren(...children) { this.children = children; this.textContent = children.map((child) => String(child ?? '')).join(''); }
  addEventListener() {}
  querySelector(selector) {
    if (selector === '[data-voice-stop]' && !this.html.includes('data-voice-stop')) return null;
    if (!this.nodes.has(selector)) this.nodes.set(selector, new FakeElement(this.ownerDocument));
    return this.nodes.get(selector);
  }
}

const documentRef = { createElement: () => new FakeElement(documentRef) };

class FakeRecognition {
  static instance = null;
  constructor() { FakeRecognition.instance = this; this.startCount = 0; }
  start() { this.startCount += 1; }
  stop() {}
}

function scheduler() {
  const timers = new Map(); let next = 1;
  return {
    schedule(fn, delay) { const id = next++; timers.set(id, { fn, delay }); return id; },
    cancel(id) { timers.delete(id); },
    run(delay) {
      const item = [...timers.entries()].find(([, timer]) => timer.delay === delay);
      if (!item) return false;
      timers.delete(item[0]); item[1].fn(); return true;
    },
  };
}

function result(text) {
  return { resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] };
}

function createVoiceHarness() {
  const adapter = new CatalogAdapter([
    { id_comando: 100, codigo: 0, nombre: 'DETENER', id_vehiculo: 7 },
    { id_comando: 103, codigo: 3, nombre: 'RETROCEDER', id_vehiculo: 7 },
  ]);
  const sessionListeners = new Set();
  const sessionContext = {
    getSelectedVehicleId: () => 7,
    isAuthenticated: () => true,
    getConnectivity: () => ({ wss: 'online', device: 'offline' }),
    getRestClient: () => ({}),
    createOperationGuard: () => ({ isCurrent: () => true }),
    subscribe: (listener) => { sessionListeners.add(listener); return () => sessionListeners.delete(listener); },
  };
  const calls = [];
  const publisher = async ({ command, vehicleId, origin }) => {
    calls.push({ command, vehicleId, origin });
    return { entregado: false };
  };
  const modalityManager = new ModalityManager();
  const broker = new ControlBroker({ sessionContext, catalogAdapter: adapter, modalityManager, publisher });
  const services = {
    sessionContext,
    eventBus: { subscribe: () => () => {} },
    catalogAdapter: adapter,
    controlBroker: broker,
    modalityManager,
    voiceInterpreter: async ({ text, catalog, vehicleId }) => {
      assert.equal(text, 'carrito ve para atras');
      assert.equal(vehicleId, 7);
      assert.equal(catalog.find((command) => command.codigo === 3).id_comando, 103);
      return { valido: true, transcripcion: text, codigo: 3, duracion_ms: 500 };
    },
  };
  return { adapter, calls, sessionListeners, services };
}

test('DT06.6-7 recorre transcripción → catálogo real → IA simulada → ControlBroker', async () => {
  const harness = createVoiceHarness();
  const timer = scheduler();
  const statuses = [];
  const module = createVoiceModule({
    mode: 'integrated',
    services: harness.services,
    options: { RecognitionImpl: FakeRecognition, schedule: timer.schedule, cancelSchedule: timer.cancel, onState: (state) => statuses.push(state.label) },
  });
  harness.services.modalityManager.register('VOZ', module);
  const container = new FakeElement(documentRef);
  await module.mount(container);
  assert.doesNotMatch(module.root.html, /data-voice-stop/);
  assert.equal(harness.adapter.resolveByCode(3).id_comando, 103);
  assert.equal(harness.adapter.resolveById(103).codigo, 3);
  await module.activate();
  module.enableListening();
  const recognition = FakeRecognition.instance;
  recognition.onresult(result('carrito ve para atrás'));
  assert.equal(timer.run(800), true);
  for (let index = 0; index < 5 && harness.calls.length === 0; index += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.calls.length, 1, `Voice no publicó; estados: ${statuses.join(' | ')}`);
  assert.equal(harness.calls[0].command.id_comando, 103);
  assert.equal(harness.calls[0].command.codigo, 3);
  assert.equal(harness.calls[0].vehicleId, 7);
  assert.equal(harness.calls[0].origin, 'MANUAL');
  assert.equal(module.root.querySelector('[data-voice-state]').textContent, 'Comando publicado');
  await module.dispose();
});

test('DT06.6-7 refresca el catálogo de Voice al cambiar el catálogo del vehículo', async () => {
  const harness = createVoiceHarness();
  const module = createVoiceModule({ mode: 'integrated', services: harness.services });
  await module.mount(new FakeElement(documentRef));
  assert.equal(module.catalog.byCode.get(3).id_comando, 103);
  harness.adapter.setCatalog([
    { id_comando: 200, codigo: 0, nombre: 'DETENER', id_vehiculo: 7 },
    { id_comando: 203, codigo: 3, nombre: 'RETROCEDER', id_vehiculo: 7 },
  ]);
  for (const listener of harness.sessionListeners) listener({ type: 'catalog_changed' });
  assert.equal(module.catalog.byCode.get(3).id_comando, 203);
  await module.dispose();
});
