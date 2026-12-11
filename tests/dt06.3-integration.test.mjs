import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createDigitalTwinModule } from 'iot-digital-twin-lab';

function createIntegratedHarness() {
  let listener = null;
  const dispatched = [];
  const catalog = {
    resolve({ commandId, code }) {
      const value = Number(commandId ?? code);
      return Number.isInteger(value) ? { id: value, id_comando: value, codigo: value, nombre: `CMD ${value}` } : null;
    },
  };
  const services = {
    sessionContext: {
      getSelectedVehicleId: () => 17,
      getGeneration: () => 4,
    },
    catalogAdapter: catalog,
    eventBus: {
      subscribe(name, callback) {
        assert.equal(name, '*');
        listener = callback;
        return () => { listener = null; };
      },
    },
  };
  const module = createDigitalTwinModule({ mode: 'integrated', services });
  module.mounted = true;
  module.viewer = {
    dispatchCommand: (code, payload) => dispatched.push({ code, payload }),
    destroy: () => {},
  };
  return { module, services, dispatched, emit: (event) => listener?.(event) };
}

test('DT06.3 importa el paquete 0.2.0 en modo integrado y no crea transporte propio', () => {
  const harness = createIntegratedHarness();
  assert.equal(harness.module.mode, 'integrated');
  assert.equal(harness.module.eventsProvided, true);
  assert.equal(typeof harness.module.publish, 'undefined');
  assert.equal(typeof harness.module.ack, 'undefined');
  assert.equal(harness.module.vehicleId, null);
});

test('Digital Twin reproduce eventos EventBus, ciclos 12/13 y auxiliares sin publicar', async () => {
  const harness = createIntegratedHarness();
  await harness.module.activate();
  harness.emit({
    event: 'nuevo_movimiento',
    vehicleId: 17,
    payload: { event: 'nuevo_movimiento', id_vehiculo: 17, id_comando: 12, codigo: 12, origen: 'MANUAL', renovacion: true },
  });
  harness.emit({
    event: 'nuevo_movimiento',
    vehicleId: 17,
    payload: { event: 'nuevo_movimiento', id_vehiculo: 17, id_comando: 5, codigo: 5, origen: 'MANUAL' },
  });
  harness.emit({
    event: 'nuevo_movimiento',
    vehicleId: 17,
    payload: { event: 'nuevo_movimiento', id_vehiculo: 17, id_comando: 13, codigo: 13, origen: 'RENOVACION_MANUAL' },
  });
  assert.deepEqual(harness.dispatched.map(({ code }) => code), [12, 5, 13]);
  assert.equal(harness.dispatched[0].payload.virtualCycle, true);
  assert.equal(harness.dispatched[2].payload.virtualCycle, true);
  assert.equal(harness.dispatched[0].payload.renewal, true);
  assert.equal(harness.module.active, true);
  assert.equal(harness.module.eventUnsubscribe !== null, true);
});

test('Digital Twin detiene ante WSS, logout, vehículo obsoleto y desmontaje', async () => {
  const harness = createIntegratedHarness();
  await harness.module.activate();
  harness.emit({ event: 'nuevo_movimiento', vehicleId: 17, payload: { event: 'nuevo_movimiento', id_vehiculo: 17, codigo: 12, origen: 'MANUAL' } });
  harness.emit({ event: 'connectivity_changed', payload: { payload: { state: 'disconnected' } } });
  harness.emit({ event: 'nuevo_movimiento', vehicleId: 99, payload: { event: 'nuevo_movimiento', id_vehiculo: 99, codigo: 5 } });
  harness.emit({ event: 'logout', payload: {} });
  assert.deepEqual(harness.dispatched.map(({ code }) => code), [12, 0, 0]);
  await harness.module.deactivate('test');
  assert.equal(harness.module.active, false);
  assert.equal(harness.module.eventUnsubscribe, null);
  await harness.module.dispose();
  assert.equal(harness.module.viewer, null);
  assert.equal(harness.module.mounted, false);
});

test('host conserva slots separados y una dependencia Git reproducible con base de Pages', async () => {
  const [html, packageJson, viteConfig] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
    readFile(new URL('../vite.config.js', import.meta.url), 'utf8'),
  ]);
  const packageData = JSON.parse(packageJson);
  assert.equal((html.match(/id="digital-twin-slot"/g) || []).length, 1);
  assert.equal((html.match(/id="monitor-digital-twin-slot"/g) || []).length, 1);
  assert.match(html, /GEMELO DIGITAL · OBSERVADOR/);
  assert.equal(packageData.dependencies['iot-digital-twin-lab'], 'git+https://github.com/Isaaias-cloud/Digital-Twin-Lab.git#c4a2e395172d46ca1b437356e3aa9de37e34fa7a');
  assert.match(viteConfig, /digitalTwinAssets/);
  assert.match(viteConfig, /carrito-iot-control/);
});
