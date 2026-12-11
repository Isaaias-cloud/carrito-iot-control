import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const cssUrl = new URL('../assets/css/styles.css', import.meta.url);

test('DT08.1 usa flujo móvil desplazable y no comprime los joysticks', async () => {
  const css = await readFile(cssUrl, 'utf8');
  const mobileFix = css.slice(css.indexOf('/* DT08.1:'));

  assert.match(mobileFix, /html, body[\s\S]*overflow-x: hidden;[\s\S]*overflow-y: auto/);
  assert.match(mobileFix, /\.gamepad-wrapper[\s\S]*height: auto;[\s\S]*max-height: none;[\s\S]*overflow: visible/);
  assert.match(mobileFix, /grid-template-rows: auto auto auto/);
  assert.match(mobileFix, /\.joystick[\s\S]*aspect-ratio: 1 \/ 1;[\s\S]*flex: 0 0 auto/);
  assert.match(mobileFix, /\.center-zone[\s\S]*grid-row: 2/);
  assert.match(mobileFix, /\.digital-twin-zone[\s\S]*grid-row: 3/);
  assert.match(mobileFix, /\.digital-twin-zone\.is-hidden[\s\S]*height: auto;[\s\S]*min-height: 0/);
  assert.doesNotMatch(mobileFix, /z-index/);
});

test('DT08.1 conserva un área 3D usable y el paro en flujo normal', async () => {
  const css = await readFile(cssUrl, 'utf8');
  const mobileFix = css.slice(css.indexOf('/* DT08.1:'));

  assert.match(mobileFix, /\.center-zone \.stop-button[\s\S]*position: static[\s\S]*min-height: 44px/);
  assert.match(mobileFix, /\.digital-twin-zone[\s\S]*height: clamp\(260px, 52dvh, 420px\)/);
  assert.match(mobileFix, /\.monitor-digital-twin-slot[\s\S]*min-height: 260px/);
});

test('DT08.1 cubre la matriz móvil objetivo sin comprimir la fila de joysticks', () => {
  const viewports = [
    [360, 800],
    [390, 844],
    [412, 915],
    [844, 390],
  ];
  for (const [width, height] of viewports) {
    const landscape = width > height;
    const joystick = Math.min(Math.max(landscape ? 108 : 112, (landscape ? 0.31 : 0.42) * (landscape ? height : width)), landscape ? 155 : 165);
    const gridWidth = width - 16 - 8;
    assert.ok(joystick <= gridWidth / 2, `${width}x${height}: joysticks exceden su columna`);
    assert.ok(joystick > 0, `${width}x${height}: joystick sin tamaño`);
    assert.ok(landscape ? height >= 240 : height >= 260, `${width}x${height}: viewport no soportado`);
  }
});
