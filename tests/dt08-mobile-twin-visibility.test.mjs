import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createDigitalTwinVisibility, DIGITAL_TWIN_VISIBILITY_KEY } from '../assets/js/digital-twin-visibility.js';

const htmlUrl = new URL('../index.html', import.meta.url);
const cssUrl = new URL('../assets/css/styles.css', import.meta.url);
const appUrl = new URL('../assets/js/app.js', import.meta.url);

function fakeElement() {
  const classes = new Set();
  const attributes = new Map();
  return {
    classList: { toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); } },
    dataset: {},
    setAttribute(name, value) { attributes.set(name, value); },
    getAttribute(name) { return attributes.get(name); },
    get textContent() { return this._text ?? ''; },
    set textContent(value) { this._text = value; },
  };
}

test('DT08 conserva la preferencia local y mantiene accesibles ambos toggles', () => {
  const values = new Map([[DIGITAL_TWIN_VISIBILITY_KEY, 'hidden']]);
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const panel = fakeElement();
  const button = fakeElement();
  const root = fakeElement();
  const visibility = createDigitalTwinVisibility({ storage, panels: [panel], buttons: [button], roots: [root] });

  assert.equal(visibility.isVisible(), false);
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(button.textContent, 'Mostrar gemelo');
  assert.equal(root.dataset.twinVisible, 'false');

  visibility.toggle();
  assert.equal(visibility.isVisible(), true);
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(button.textContent, 'Ocultar gemelo');
  assert.equal(values.get(DIGITAL_TWIN_VISIBILITY_KEY), 'visible');
});

test('DT08 declara responsive, colapso sin espacio y un solo módulo reutilizable', async () => {
  const [html, css, app] = await Promise.all([
    readFile(htmlUrl, 'utf8'),
    readFile(cssUrl, 'utf8'),
    readFile(appUrl, 'utf8'),
  ]);
  assert.equal((html.match(/data-digital-twin-panel/g) || []).length, 2);
  assert.equal((html.match(/data-digital-twin-toggle/g) || []).length, 2);
  assert.match(html, /aria-controls="digital-twin-slot"/);
  assert.match(html, /aria-controls="monitor-digital-twin-slot"/);
  assert.match(css, /\.gamepad-shell\[data-twin-visible="false"\]/);
  assert.match(css, /\.is-hidden \.digital-twin-slot/);
  assert.match(css, /@media \(max-width: 767px\)/);
  assert.match(css, /safe-area-inset-top/);
  assert.match(app, /createDigitalTwinVisibility/);
  assert.equal((app.match(/createDigitalTwinModule\(/g) || []).length, 1);
  assert.match(app, /digitalTwinModule\.mount\(container\)/);
});
