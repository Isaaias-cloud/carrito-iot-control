import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const projectRoot = path.resolve(import.meta.dirname, '..');
const distRoot = path.join(projectRoot, 'dist');
const htmlPath = path.join(distRoot, 'index.html');
const manifestPath = path.join(distRoot, 'assets', 'models', 'excavator', 'manifest.json');
const previewPath = path.join(distRoot, 'assets', 'models', 'excavator', 'assembled_preview.png');
const visionAssetPaths = [
  path.join(distRoot, 'assets', 'vision', 'vision_bundle.mjs'),
  path.join(distRoot, 'assets', 'vision', 'models', 'hand_landmarker.task'),
  path.join(distRoot, 'assets', 'vision', 'wasm', 'vision_wasm_internal.js'),
  path.join(distRoot, 'assets', 'vision', 'wasm', 'vision_wasm_internal.wasm'),
];
const publicBase = '/carrito-iot-control/';
const forbiddenPattern = /(?:^|\/)(?:\.env(?:\..*)?|.*(?:credentials|secrets).*|.*\.(?:pem|key|sql|dump|bak|mp3))$/i;

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(absolute));
    else files.push(absolute);
  }
  return files;
}

if (!await exists(htmlPath)) {
  throw new Error(`No se encontró ${path.relative(projectRoot, htmlPath)}. Ejecuta npm run build primero.`);
}

const html = await readFile(htmlPath, 'utf8');
if (!html.includes(publicBase)) {
  throw new Error(`dist/index.html no contiene el prefijo esperado ${publicBase}`);
}

const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
  .map(([, value]) => value)
  .filter((value) => !/^(?:[a-z]+:|\/\/|#|data:)/i.test(value));

const missing = [];
for (const reference of references) {
  const withoutQuery = reference.split(/[?#]/, 1)[0];
  const relative = withoutQuery.replace(/^\/+/, '').replace(/^carrito-iot-control\//, '');
  if (!relative) continue;
  if (!await exists(path.join(distRoot, relative))) missing.push(reference);
}

if (missing.length) {
  throw new Error(`Recursos faltantes en dist: ${missing.join(', ')}`);
}

if (!await exists(manifestPath) || !await exists(previewPath)) {
  throw new Error('Falta el manifiesto o el preview del Digital Twin en dist.');
}

const visionAssetChecks = await Promise.all(visionAssetPaths.map(async (filePath) => ({ filePath, present: await exists(filePath) })));
const missingVisionAssets = visionAssetChecks.filter(({ present }) => !present).map(({ filePath }) => filePath);
if (missingVisionAssets.length) {
  throw new Error(`Faltan recursos de Vision Lab en dist: ${missingVisionAssets.map((filePath) => path.relative(distRoot, filePath)).join(', ')}`);
}

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
if (!Array.isArray(manifest.components) || manifest.components.length !== 17) {
  throw new Error(`El manifiesto del Digital Twin debe contener 17 componentes; recibió ${manifest.components?.length ?? 0}.`);
}

const missingModelAssets = [];
for (const component of manifest.components) {
  if (!component?.stl || !await exists(path.join(distRoot, component.stl))) missingModelAssets.push(component?.stl || component?.id || 'desconocido');
}
if (missingModelAssets.length) {
  throw new Error(`STL faltantes en dist: ${missingModelAssets.join(', ')}`);
}

const forbidden = (await walk(distRoot))
  .map((file) => path.relative(distRoot, file).replaceAll(path.sep, '/'))
  .filter((file) => forbiddenPattern.test(`/${file}`));

if (forbidden.length) {
  throw new Error(`Archivos privados o no permitidos en dist: ${forbidden.join(', ')}`);
}

console.log(`OK: ${references.length} referencias locales verificadas; prefijo ${publicBase}; sin archivos privados.`);
