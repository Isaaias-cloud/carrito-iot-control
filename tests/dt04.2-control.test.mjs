import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ManualControlError,
  classifyCommandPublication,
  commandPublicationMessage,
  publishManualCommand,
} from '../assets/js/manual-control-policy.js';

const commands = [
  { id_comando: 10, codigo: 0, nombre: 'DETENER' },
  { id_comando: 11, codigo: 1, nombre: 'AVANZAR' },
  { id_comando: 12, codigo: 2, nombre: 'GIRA_IZQUIERDA' },
  { id_comando: 13, codigo: 3, nombre: 'RETROCEDER' },
  { id_comando: 14, codigo: 4, nombre: 'GIRAR_DERECHA' },
  { id_comando: 18, codigo: 8, nombre: 'LUZ' },
];

function fakeApi(response = { entregado: false }) {
  const calls = [];
  return {
    calls,
    api: {
      request: async (path, options) => {
        calls.push({ path, options });
        return response;
      },
    },
  };
}

const ready = { authenticated: true, authorized: true, catalogAvailable: true, wssConnected: true };

test('publica comandos manuales aunque el ESP esté desconectado', async () => {
  const { api, calls } = fakeApi({ entregado: false });
  const result = await publishManualCommand({
    api,
    vehicleId: 1,
    command: commands[1],
    deviceConnected: false,
    ...ready,
  });

  assert.deepEqual(result, { entregado: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/vehiculos/1/comando');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].options.body)), {
    id_comando: 11,
    conectado: false,
    origen: 'MANUAL',
  });
  assert.deepEqual(classifyCommandPublication(result), {
    published: true,
    delivered: false,
    physicalExecutionConfirmed: false,
    deliveryState: 'NO_ENTREGADO',
  });
  assert.match(commandPublicationMessage(result, 'AVANZAR').message, /Control virtual disponible/);
});

test('publica con ESP conectado y conserva el mismo contrato REST', async () => {
  const { api, calls } = fakeApi({ entregado: true });
  await publishManualCommand({ api, vehicleId: 1, command: commands[2], deviceConnected: true, ...ready });
  assert.equal(calls[0].options.body.conectado, true);
  assert.equal(calls[0].options.body.id_comando, 12);
});

test('device_ready falso y ausencia de confirmación física no bloquean la publicación', async () => {
  const { api, calls } = fakeApi({ entregado: false, device_ready: false });
  await publishManualCommand({
    api,
    vehicleId: 1,
    command: commands[3],
    deviceConnected: false,
    deviceReady: false,
    physicalConfirmation: false,
    ...ready,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.body.conectado, false);
});

test('permite avance, retroceso, giros, DETENER y luz usando el catálogo', async () => {
  const { api, calls } = fakeApi({ entregado: false });
  for (const command of commands) {
    await publishManualCommand({ api, vehicleId: 1, command, deviceConnected: false, ...ready });
  }
  assert.deepEqual(calls.map(({ options }) => options.body.id_comando), [10, 11, 12, 13, 14, 18]);
});

test('rechaza publicación si WSS está desconectado y no reintenta al reconectar', async () => {
  const { api, calls } = fakeApi({ entregado: false });
  await assert.rejects(
    publishManualCommand({ api, vehicleId: 1, command: commands[1], deviceConnected: false, ...ready, wssConnected: false }),
    (error) => error instanceof ManualControlError && error.code === 'WSS_UNAVAILABLE',
  );
  assert.equal(calls.length, 0);
  // La reconexión no reproduce solicitudes anteriores: solo una nueva acción explícita publica.
  await publishManualCommand({ api, vehicleId: 1, command: commands[1], deviceConnected: false, ...ready });
  assert.equal(calls.length, 1);
});

test('conserva bloqueos de sesión, autorización y catálogo', async () => {
  const { api, calls } = fakeApi();
  for (const field of ['authenticated', 'authorized', 'catalogAvailable']) {
    await assert.rejects(
      publishManualCommand({ api, vehicleId: 1, command: commands[1], deviceConnected: false, ...ready, [field]: false }),
      ManualControlError,
    );
  }
  assert.equal(calls.length, 0);
});

test('distingue publicación, entrega y ejecución física no confirmada', () => {
  assert.deepEqual(classifyCommandPublication({ entregado: true }), {
    published: true,
    delivered: true,
    physicalExecutionConfirmed: false,
    deliveryState: 'ENTREGADO',
  });
  assert.match(commandPublicationMessage({ entregado: true }, 'LUZ').message, /no se confirma/);
});
