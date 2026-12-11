import test from 'node:test';
import assert from 'node:assert/strict';

let sequence = 0;

async function loadConfig(hostname, search = '') {
  const previousLocation = globalThis.location;
  globalThis.location = { hostname, search };
  try {
    sequence += 1;
    return await import(`../assets/js/config.js?dt043=${sequence}`);
  } finally {
    if (previousLocation === undefined) delete globalThis.location;
    else globalThis.location = previousLocation;
  }
}

test('localhost sin selector usa REST/WSS de producción', async () => {
  const { APP_CONFIG, websocketUrl } = await loadConfig('localhost');
  assert.equal(APP_CONFIG.environment, 'production');
  assert.equal(APP_CONFIG.apiBaseUrl, 'https://api-iot-26.duckdns.org');
  assert.equal(APP_CONFIG.websocketBaseUrl, 'wss://api-iot-26.duckdns.org');
  assert.equal(websocketUrl(1, 'jwt-test'), 'wss://api-iot-26.duckdns.org/ws/vehiculo/1?token=jwt-test');
});

test('backend local solo se selecciona explícitamente con env=local', async () => {
  const { APP_CONFIG, websocketUrl } = await loadConfig('localhost', '?env=local');
  assert.equal(APP_CONFIG.environment, 'local');
  assert.equal(APP_CONFIG.apiBaseUrl, 'http://127.0.0.1:8000');
  assert.equal(APP_CONFIG.websocketBaseUrl, 'ws://127.0.0.1:8000');
  assert.equal(websocketUrl(1, 'jwt-test'), 'ws://127.0.0.1:8000/ws/vehiculo/1?token=jwt-test');
});

test('env=production mantiene producción desde cualquier host', async () => {
  const { APP_CONFIG } = await loadConfig('127.0.0.1', '?env=production');
  assert.equal(APP_CONFIG.environment, 'production');
  assert.equal(APP_CONFIG.apiBaseUrl, 'https://api-iot-26.duckdns.org');
  assert.equal(APP_CONFIG.websocketBaseUrl, 'wss://api-iot-26.duckdns.org');
});

test('GitHub Pages usa producción sin selector adicional', async () => {
  const { APP_CONFIG } = await loadConfig('isaaias-cloud.github.io');
  assert.equal(APP_CONFIG.environment, 'production');
  assert.equal(APP_CONFIG.apiBaseUrl, 'https://api-iot-26.duckdns.org');
});
