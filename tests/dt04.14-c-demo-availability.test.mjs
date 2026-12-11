import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAuthorizedDemos } from '../assets/js/demo-catalog.js';

test('combina demos autorizadas empresariales y privadas sin duplicar id_demo', () => {
  const result = mergeAuthorizedDemos(
    [{ id_demo: 4, nombre: 'Demo 1', alcance: 'USUARIO' }],
    [
      { id_demo: 4, nombre: 'Demo 1 duplicada', alcance: 'USUARIO' },
      { id_demo: 9, nombre: 'Demo empresa', alcance: 'EMPRESA' },
      { id_demo: 'invalido', nombre: 'No debe aparecer' },
    ],
  );

  assert.deepEqual(result.map((demo) => demo.id_demo), [4, 9]);
  assert.equal(result[0].nombre, 'Demo 1 duplicada');
});

test('un catálogo vacío no se convierte en una dependencia del ESP', () => {
  assert.deepEqual(mergeAuthorizedDemos([], []), []);
});
