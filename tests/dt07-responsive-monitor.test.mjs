import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const htmlUrl = new URL('../index.html', import.meta.url);
const cssUrl = new URL('../assets/css/styles.css', import.meta.url);
const appUrl = new URL('../assets/js/app.js', import.meta.url);
const navigationUrl = new URL('../assets/js/navigation.js', import.meta.url);

test('DT07 prepara monitoreo con un único visor reubicable y navegación segura', async () => {
  const [html, css, app, navigation] = await Promise.all([
    readFile(htmlUrl, 'utf8'),
    readFile(cssUrl, 'utf8'),
    readFile(appUrl, 'utf8'),
    readFile(navigationUrl, 'utf8'),
  ]);
  assert.equal((html.match(/id="digital-twin-slot"/g) || []).length, 1);
  assert.equal((html.match(/id="monitor-digital-twin-slot"/g) || []).length, 1);
  assert.match(html, /no publica comandos ni representa mediciones físicas/);
  assert.match(app, /digitalTwinModule\.mount\(container\)/);
  assert.match(app, /monitorDigitalTwinSlot/);
  assert.match(app, /target\.activate\(next === 'MOTION' \? \{ requestSensors: true \} : \{\}\)/);
  assert.match(app, /if \(view === 'monitor' && controlModality !== 'MANUAL'\)/);
  assert.match(navigation, /onViewChange/);
  assert.match(css, /\.monitor-digital-twin-slot/);
  assert.match(css, /@media \(max-width: 767px\) and \(orientation: portrait\)/);
  assert.match(css, /overflow-x: hidden/);
  assert.match(css, /safe-area-inset-top/);
  assert.match(css, /safe-area-inset-bottom/);
});
