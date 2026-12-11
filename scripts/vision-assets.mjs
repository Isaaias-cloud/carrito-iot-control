import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const ASSET_PREFIX = '/assets/vision/';
const PAGES_PREFIX = '/carrito-iot-control';

function packageAssetRoot() {
  return path.resolve(process.cwd(), 'node_modules', 'iot-vision-lab', 'assets');
}

function requestedFiles(root) {
  return [
    path.join(root, 'js', 'vendor', 'vision_bundle.mjs'),
    path.join(root, 'models', 'hand_landmarker.task'),
    ...readdirSync(path.join(root, 'wasm'), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.startsWith('vision_wasm_'))
      .map((entry) => path.join(root, 'wasm', entry.name)),
  ];
}

function resolvePackageAsset(root, requestPath) {
  const relative = decodeURIComponent(requestPath.slice(ASSET_PREFIX.length));
  if (!relative || relative.includes('\0')) return null;
  const mapping = {
    'vision_bundle.mjs': path.join(root, 'js', 'vendor', 'vision_bundle.mjs'),
    'models/hand_landmarker.task': path.join(root, 'models', 'hand_landmarker.task'),
  };
  const absolute = mapping[relative] || (relative.startsWith('wasm/')
    ? path.join(root, 'wasm', path.basename(relative))
    : null);
  if (!absolute) return null;
  const rootPrefix = `${root}${path.sep}`;
  if (!absolute.startsWith(rootPrefix)) return null;
  try {
    return statSync(absolute).isFile() ? absolute : null;
  } catch {
    return null;
  }
}

function contentType(filePath) {
  if (filePath.endsWith('.mjs')) return 'text/javascript';
  if (filePath.endsWith('.task')) return 'application/octet-stream';
  if (filePath.endsWith('.js')) return 'text/javascript';
  return 'application/octet-stream';
}

export function visionAssets() {
  return {
    name: 'vision-package-assets',
    buildStart() {
      const root = packageAssetRoot();
      const missing = requestedFiles(root).filter((file) => !statSync(file, { throwIfNoEntry: false })?.isFile());
      if (missing.length) throw new Error(`Faltan recursos de Vision Lab: ${missing.join(', ')}`);
    },
    generateBundle() {
      const root = packageAssetRoot();
      for (const source of requestedFiles(root)) {
        const relative = path.relative(root, source).split(path.sep).join('/');
        const output = relative === 'js/vendor/vision_bundle.mjs'
          ? 'assets/vision/vision_bundle.mjs'
          : `assets/vision/${relative}`;
        this.emitFile({ type: 'asset', fileName: output, source: readFileSync(source) });
      }
    },
    configureServer(server) {
      const root = packageAssetRoot();
      server.middlewares.use((request, response, next) => {
        const pathname = String(request.url ?? '/').split('?')[0];
        if (!pathname.startsWith(ASSET_PREFIX)) { next(); return; }
        const filePath = resolvePackageAsset(root, pathname);
        if (!filePath) { next(); return; }
        response.statusCode = 200;
        response.setHeader('Content-Type', contentType(filePath));
        response.end(readFileSync(filePath));
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, _response, next) => {
        const original = request.url ?? '/';
        const [pathname, query] = original.split('?');
        if (pathname === PAGES_PREFIX || pathname.startsWith(`${PAGES_PREFIX}/`)) {
          const stripped = pathname.slice(PAGES_PREFIX.length) || '/';
          request.url = `${stripped}${query ? `?${query}` : ''}`;
        }
        next();
      });
    },
  };
}
