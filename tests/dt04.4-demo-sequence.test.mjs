import test from 'node:test';
import assert from 'node:assert/strict';
import { demoStepCanRenew, normalizeStoredDemoSteps } from '../assets/js/demo-sequence.js';

function catalog(commands) {
  return { byId: new Map(commands.map((command) => [command.id_comando, command])) };
}

test('recupera pasos por ID de catálogo y conserva orden, duración y pausa', () => {
  const commandIndex = catalog([
    { id_comando: 91, codigo: 12, nombre: 'MIRAR_ARRIBA', activo: true },
    { id_comando: 92, codigo: 0, nombre: 'DETENER', activo: true },
  ]);
  const steps = normalizeStoredDemoSteps([
    { id_demo: 3, orden: 2, id_comando: 92, duracion_ms: 100, pausa_ms: 25 },
    { id_demo: 3, orden: 1, id_comando: 91, duracion_ms: 1200, pausa_ms: 80 },
  ], commandIndex);
  assert.deepEqual(steps.map((step) => [step.order, step.commandId, step.durationMs, step.pauseMs]), [
    [1, 91, 1200, 80],
    [2, 92, 100, 25],
  ]);
  assert.equal(demoStepCanRenew(steps[0].command), true);
  assert.equal(demoStepCanRenew(steps[1].command), false);
});

test('rechaza comandos ausentes, código 7 y órdenes duplicados sin sustituir datos', () => {
  const commandIndex = catalog([{ id_comando: 71, codigo: 7, nombre: 'DEMO', activo: true }]);
  assert.throws(() => normalizeStoredDemoSteps([{ orden: 1, id_comando: 999, duracion_ms: 1 }], commandIndex), /catálogo autorizado/);
  assert.throws(() => normalizeStoredDemoSteps([{ orden: 1, id_comando: 71, duracion_ms: 1 }], commandIndex), /código 7/);
  const movementCatalog = catalog([{ id_comando: 1, codigo: 1, nombre: 'AVANZAR', activo: true }]);
  assert.throws(() => normalizeStoredDemoSteps([
    { orden: 1, id_comando: 1, duracion_ms: 1 },
    { orden: 1, id_comando: 1, duracion_ms: 2 },
  ], movementCatalog), /orden de pasos inválido/);
});
