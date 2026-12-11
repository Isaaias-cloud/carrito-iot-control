import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const ASSET_PREFIX = '/assets/models/excavator/';
const PAGES_PREFIX = '/carrito-iot-control';

function collectFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? collectFiles(absolute) : [absolute];
  });
}

function packageAssetRoot() {
  return path.resolve(process.cwd(), 'node_modules', 'iot-digital-twin-lab', 'assets', 'models', 'excavator');
}

function contentType(filePath) {
  if (filePath.endsWith('.json')) return 'application/json';
  if (filePath.endsWith('.stl')) return 'model/stl';
  if (filePath.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

function resolvePackageAsset(root, requestPath) {
  const relative = decodeURIComponent(requestPath.slice(ASSET_PREFIX.length));
  if (!relative || relative.includes('\0')) return null;
  const absolute = path.resolve(root, relative);
  const rootPrefix = `${root}${path.sep}`;
  if (!absolute.startsWith(rootPrefix)) return null;
  try {
    return statSync(absolute).isFile() ? absolute : null;
  } catch {
    return null;
  }
}

export function digitalTwinAssets() {
  return {
    name: 'digital-twin-package-assets',
    buildStart() {
      const root = packageAssetRoot();
      if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
        throw new Error('No se encontró assets/models/excavator dentro de iot-digital-twin-lab.');
      }
    },
    generateBundle() {
      const root = packageAssetRoot();
      for (const source of collectFiles(root)) {
        const relative = path.relative(root, source).split(path.sep).join('/');
        this.emitFile({
          type: 'asset',
          fileName: `assets/models/excavator/${relative}`,
          source: readFileSync(source),
        });
      }
    },
    configureServer(server) {
      const root = packageAssetRoot();
      server.middlewares.use((request, response, next) => {
        const pathname = String(request.url ?? '/').split('?')[0];
        if (!pathname.startsWith(ASSET_PREFIX)) {
          next();
          return;
        }
        const filePath = resolvePackageAsset(root, pathname);
        if (!filePath) {
          next();
          return;
        }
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
