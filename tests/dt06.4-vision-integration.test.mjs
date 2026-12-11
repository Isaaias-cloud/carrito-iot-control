import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createVisionModule } from 'iot-vision-lab';
import { CatalogAdapter } from '../assets/js/catalog-adapter.js';
import { ControlBroker } from '../assets/js/control-broker.js';
import { ModalityManager } from '../assets/js/modality-manager.js';

function createServices() {
  const calls = [];
  const sessionContext = {
    isAuthenticated: () => true,
    getSelectedVehicleId: () => 17,
    getConnectivity: () => ({ wss: 'online', device: 'offline' }),
    getRestClient: () => ({ }),
    createOperationGuard: () => ({ isCurrent: () => true }),
  };
  const catalogAdapter = new CatalogAdapter([
    { id_comando: 120, codigo: 12, nombre: 'MIRAR_ARRIBA' },
    { id_comando: 130, codigo: 13, nombre: 'MIRAR_ABAJO' },
    { id_comando: 100, codigo: 0, nombre: 'DETENER' },
  ]);
  const modalityManager = new ModalityManager();
  const controlBroker = new ControlBroker({
    sessionContext,
    catalogAdapter,
    modalityManager,
    publisher: async (payload) => {
      calls.push(payload);
      return { id_comando: payload.command.id_comando, entregado: false };
    },
  });
  const eventBus = { subscribe: () => () => {} };
  return { calls, sessionContext, catalogAdapter, modalityManager, controlBroker, eventBus };
}

test('Vision integrado reutiliza ControlBroker y conserva el origen VISION', async () => {
  const services = createServices();
  const module = createVisionModule({ mode: 'integrated', services });
  const result = await module.publishIntent({ vehicleId: 17, code: 12 });
  assert.equal(result.published, true);
  assert.equal(result.command.codigo, 12);
  assert.equal(services.calls[0].origin, 'MANUAL');
  assert.equal(services.calls[0].deviceConnected, false);
  assert.equal(services.calls[0].wssConnected, true);
});

test('activar y desactivar Vision arbitra la modalidad sin abrir cámara por sí solo', async () => {
  const services = createServices();
  const module = createVisionModule({ mode: 'integrated', services });
  let resetPreparation = 0;
  let disableCalls = 0;
  module.mounted = true;
  module.controller = {
    resetPreparation: () => { resetPreparation += 1; },
    disable: () => { disableCalls += 1; },
  };
  await module.activate();
  assert.equal(module.active, true);
  assert.equal(services.modalityManager.getState().active, 'VISION');
  assert.equal(resetPreparation, 1);
  assert.equal(module.camera, null);
  await module.deactivate('test');
  assert.equal(module.active, false);
  assert.equal(services.modalityManager.getState().active, 'IDLE');
  assert.equal(disableCalls, 1);
});

test('host expone selector Manual/Gestos, cámara explícita y un único slot del Vision local', async () => {
  const [html, app, ui, css, packageJson] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../assets/js/ui.js', import.meta.url), 'utf8'),
    readFile(new URL('../assets/css/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ]);
  const dependencies = JSON.parse(packageJson).dependencies;
  assert.equal((html.match(/id="vision-slot"/g) || []).length, 1);
  assert.match(html, /id="modality-manual"/);
  assert.match(html, /id="modality-vision"[^>]*>Cámara<\/button>/);
  assert.match(html, /id="vision-start-camera"/);
  assert.match(html, /id="digital-twin-audio"[^>]+aria-pressed="false"/);
  assert.match(html, /audio virtual/i);
  assert.match(app, /createVisionModule/);
  assert.match(app, /services: \{ sessionContext, eventBus, controlBroker, catalogAdapter, modalityManager \}/);
  assert.match(app, /automaticActivation: true/);
  assert.match(app, /requireDeviceConnected: false/);
  assert.match(app, /visionModule\.startCamera\(\)/);
  assert.match(app, /visionModule\.controller\?\.manualStop\?\.\(\)/);
  assert.match(app, /digitalTwinModule\.setAudioEnabled\(enabled\)/);
  assert.match(ui, /controlModality !== 'manual'/);
  assert.match(ui, /element\.hidden = !isManual/);
  assert.match(css, /\.vision-module__stage video \{ transform: scaleX\(-1\); \}/);
  assert.match(css, /grid-template-columns: minmax\(0, 1\.55fr\) minmax\(280px, 1fr\)/);
  assert.equal(dependencies['iot-digital-twin-lab'], 'git+https://github.com/Isaaias-cloud/Digital-Twin-Lab.git#c4a2e395172d46ca1b437356e3aa9de37e34fa7a');
  assert.equal(dependencies['iot-vision-lab'], 'git+https://github.com/Isaaias-cloud/Vision-Lab.git#c89cad53019460b410177ea229f6f90961a8bcf1');
  assert.equal(dependencies['@mediapipe/tasks-vision'], 'file:vendor/mediapipe-tasks-vision-0.10.21.tgz');
});
