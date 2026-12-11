import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createMotionModule } from 'iot-motion-lab';
import { createVisionModule } from 'iot-vision-lab';
import { createVoiceModule } from 'iot-voice-lab';
import { ModalityManager } from '../assets/js/modality-manager.js';

function createIntegratedModules() {
  const resources = { visionStop: 0, trackerClose: 0, voiceDisable: 0, demoCancel: 0, sensorStop: 0 };
  const sessionContext = {
    getSelectedVehicleId: () => 7,
    isAuthenticated: () => true,
    getConnectivity: () => ({ wss: 'online', device: 'offline' }),
    createOperationGuard: () => ({ isCurrent: () => true }),
  };
  const eventBus = { subscribe: () => () => {} };
  const controlBroker = {
    publish: async () => ({ published: true, delivered: false, response: {} }),
    stop: async () => ({ published: true, delivered: false, response: {} }),
  };
  const catalogAdapter = { list: () => [
    { id_comando: 100, codigo: 0, nombre: 'DETENER' },
    { id_comando: 109, codigo: 9, nombre: 'GIRAR_PALA_IZQUIERDA' },
  ] };
  const modalityManager = new ModalityManager();
  const services = { sessionContext, eventBus, controlBroker, catalogAdapter, modalityManager, voiceInterpreter: async () => ({ valido: true, codigo: 9 }) };
  const vision = createVisionModule({ mode: 'integrated', services });
  vision.mounted = true;
  vision.controller = {
    resetPreparation() {},
    disable() {},
    onWsError() {},
  };
  vision.camera = { active: false, stop: () => { resources.visionStop += 1; } };
  vision.tracker = { close: () => { resources.trackerClose += 1; } };
  vision.renderer = { clear() {} };
  const voice = createVoiceModule({ mode: 'integrated', services });
  voice.mounted = true;
  voice.wakeWord = { disable: () => { resources.voiceDisable += 1; } };
  voice.demoRunner = { cancel: async () => { resources.demoCancel += 1; } };
  const motion = createMotionModule({ mode: 'integrated', services });
  motion.mounted = true;
  motion.controller = { critical() {}, setContext() {}, dispose() {} };
  motion.sensor = { stop: () => { resources.sensorStop += 1; } };
  modalityManager.register('VISION', vision);
  modalityManager.register('MOTION', motion);
  modalityManager.register('VOZ', voice);
  modalityManager.register('MANUAL');
  return { modalityManager, modules: { VISION: vision, MOTION: motion, VOZ: voice }, resources };
}

test('DT06.5.1 recorre las 12 transiciones dirigidas con módulos integrados reales', async () => {
  const { modalityManager, modules } = createIntegratedModules();
  const sources = ['MANUAL', 'VISION', 'MOTION', 'VOZ'];
  for (const from of sources) {
    for (const to of sources) {
      if (from === to) continue;
      await modalityManager.activate(from);
      await modalityManager.activate(to);
      assert.equal(modalityManager.getState().active, to);
      for (const [source, module] of Object.entries(modules)) assert.equal(module.active, source === to);
    }
  }
  await modalityManager.stop('DETENER transición');
  assert.equal(modalityManager.getState().active, 'IDLE');
});

test('DT06.5.1 hace idempotentes las activaciones, desactivaciones y la recursión reentrante', async () => {
  const { modalityManager, modules } = createIntegratedModules();
  await modalityManager.activate('VISION');
  await modalityManager.activate('VISION');
  await modules.VISION.deactivate('primera');
  await modules.VISION.deactivate('segunda');
  assert.equal(modalityManager.getState().active, 'IDLE');

  let reentrantCalls = 0;
  const reentrant = new ModalityManager();
  reentrant.register('VISION', {
    activate() {},
    deactivate() { reentrantCalls += 1; return reentrant.deactivate('VISION', 'reentrada'); },
  });
  await reentrant.activate('VISION');
  await reentrant.deactivate('VISION', 'externa');
  await reentrant.transitionTail;
  assert.equal(reentrant.getState().active, 'IDLE');
  assert.equal(reentrantCalls, 1);
});

test('DT06.5.1 serializa activación asíncrona, desactivación rápida y fallos', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const manager = new ModalityManager();
  manager.register('VISION', {
    activate: async () => { calls.push('activate:start'); await gate; calls.push('activate:end'); },
    deactivate: async ({ reason }) => { calls.push(`deactivate:${reason}`); },
  });
  const activating = manager.activate('VISION');
  const deactivating = manager.deactivate('VISION', 'rápida');
  release();
  await Promise.all([activating, deactivating]);
  assert.equal(manager.getState().active, 'IDLE');
  assert.deepEqual(calls, ['activate:start', 'activate:end', 'deactivate:rápida']);

  const failed = new ModalityManager();
  let cleanup = 0;
  failed.register('VISION', { activate: async () => { throw new Error('fallo de activación'); }, deactivate: async () => { cleanup += 1; } });
  await assert.rejects(failed.activate('VISION'), /fallo de activación/);
  assert.equal(failed.getState().active, 'IDLE');
  assert.equal(cleanup, 1);
});

test('DT06.5.1 entrega DETENER durante una transición sin esperar el cleanup', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let stopObserved = false;
  const manager = new ModalityManager({ onCriticalStop: () => { stopObserved = true; } });
  manager.register('VISION', { activate: async () => gate, deactivate() {} });
  const activating = manager.activate('VISION');
  const stopping = manager.stop('DETENER prioritario');
  assert.equal(stopObserved, true);
  release();
  await Promise.all([activating, stopping]);
  assert.equal(manager.getState().active, 'IDLE');
});

test('DT06.5.1 libera recursos al cerrar sesión y mantiene el Digital Twin fuera del árbitro', async () => {
  const { modalityManager, modules, resources } = createIntegratedModules();
  for (const source of ['VISION', 'MOTION', 'VOZ']) {
    await modalityManager.activate(source);
    modules[source].handleHostEvent({ event: 'logout' });
    await modalityManager.transitionTail;
    assert.equal(modalityManager.getState().active, 'IDLE');
    assert.equal(modules[source].active, false);
  }
  assert.ok(resources.visionStop >= 1);
  assert.ok(resources.trackerClose >= 1);
  assert.ok(resources.sensorStop >= 1);
  assert.ok(resources.voiceDisable >= 1);
  assert.ok(resources.demoCancel >= 1);

  const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');
  assert.match(app, /const digitalTwinModule = createDigitalTwinModule/);
  assert.doesNotMatch(app, /modalityManager\.register\('DIGITAL_TWIN'/);
});
