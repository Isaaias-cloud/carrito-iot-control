import assert from 'node:assert/strict';
import test from 'node:test';
import { RestClient } from '../assets/js/rest-client.js';
import { createMotionModule } from 'iot-motion-lab';
import { createVoiceModule } from 'iot-voice-lab';

class FakeElement {
  constructor(documentRef) { this.ownerDocument = documentRef; this.parentNode = null; this.listeners = new Map(); this.nodes = new Map(); }
  set innerHTML(value) { this.html = value; }
  appendChild(child) { child.parentNode = this; return child; }
  replaceChildren(...children) { this.children = children; children.filter((child) => child && typeof child === 'object').forEach((child) => { child.parentNode = this; }); }
  removeChild(child) { if (this.children) this.children = this.children.filter((item) => item !== child); child.parentNode = null; }
  querySelector(selector) {
    if (!this.nodes.has(selector)) {
      const node = new FakeElement(this.ownerDocument);
      node.textContent = '';
      node.addEventListener = (name, handler) => this.listeners.set(`${selector}:${name}`, handler);
      this.nodes.set(selector, node);
    }
    return this.nodes.get(selector);
  }
}

function fakeDocument() {
  return { createElement: () => new FakeElement(documentRef) };
  // `documentRef` is assigned before the factory is used.
}
const documentRef = { createElement: () => new FakeElement(documentRef) };

function servicesFor(calls) {
  const catalog = [
    [0, 'DETENER'], [9, 'GIRAR_PALA_IZQUIERDA'], [10, 'GIRAR_PALA_DERECHA'],
    [12, 'MIRAR_ARRIBA'], [13, 'MIRAR_ABAJO'],
  ].map(([codigo, nombre]) => ({ id_comando: 100 + codigo, codigo, nombre, activo: true }));
  return {
    sessionContext: {
      getSelectedVehicleId: () => 7,
      isAuthenticated: () => true,
      getConnectivity: () => ({ wss: 'online' }),
      createOperationGuard: () => ({ isCurrent: () => true }),
    },
    catalogAdapter: { list: () => catalog },
    eventBus: { subscribe: () => () => {} },
    modalityManager: {
      active: 'IDLE',
      getState() { return { active: this.active }; },
      async activate(source) { this.active = source; },
      async deactivate() { this.active = 'IDLE'; },
    },
    controlBroker: {
      async publish(input) { calls.push({ type: 'publish', input }); return { published: true, delivered: true, response: {} }; },
      async stop(input) { calls.push({ type: 'stop', input }); return { published: true, delivered: true, response: {} }; },
    },
  };
}

test('RestClient conserva FormData y deja el boundary al navegador', async () => {
  const previousFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (_url, options) => {
    request = options;
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ valido: true }) };
  };
  try {
    const client = new RestClient({ baseUrl: 'https://api.example', authSession: { getAccessToken: () => 'jwt' } });
    const form = new FormData();
    form.append('text', 'mover');
    await client.request('/voice/interpret', { method: 'POST', body: form });
    assert.equal(request.body, form);
    assert.equal(request.headers['Content-Type'], undefined);
    assert.equal(request.headers.Authorization, 'Bearer jwt');
  } finally { globalThis.fetch = previousFetch; }
});

test('Motion integrado no solicita sensores al montar y delega al broker único', async () => {
  const calls = [];
  const services = servicesFor(calls);
  const module = createMotionModule({
    mode: 'integrated', services,
    options: {
      orientationTarget: { addEventListener() {}, removeEventListener() {} },
      motionTarget: { addEventListener() {}, removeEventListener() {} },
      secureContextProvider: () => true,
    },
  });
  const container = new FakeElement(documentRef);
  await module.mount(container);
  assert.equal(module.sensorsActive, false);
  assert.equal(calls.length, 0);
  await module.activate();
  await module.enableSensors();
  for (let index = 0; index < 12; index += 1) module.processSample({ valid: true, at: index, orientation: { alpha: 0, beta: 0, gamma: 0, screenAngle: 0 }, vertical: { value: 0 } });
  assert.equal(module.calibrate(), true);
  assert.equal(module.controller.setRemoteControlEnabled(true), true);
  await module.controller.requestButton(9);
  assert.equal(calls.at(-1).input.source, 'MOTION');
  assert.equal(calls.at(-1).input.code, 9);
  await module.stop('DETENER prueba', { explicit: true });
  assert.equal(calls.at(-1).type, 'stop');
  await module.dispose();
});

test('Voice integrado permanece sin micrófono automático y publica por el broker', async () => {
  const calls = [];
  const services = servicesFor(calls);
  const module = createVoiceModule({ mode: 'integrated', services: { ...services, voiceInterpreter: async () => ({ valido: true, codigo: 9 }) } });
  const container = new FakeElement(documentRef);
  await module.mount(container);
  await module.activate();
  assert.equal(module.listening, false);
  assert.equal(calls.length, 0);
  await module.publish({ id_comando: 109, codigo: 9, nombre: 'GIRAR_PALA_IZQUIERDA' });
  assert.equal(calls.at(-1).input.source, 'VOZ');
  await module.dispose();
});
