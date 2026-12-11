import { IntegrationContractError } from './integration-contracts.js';
import { normalizeName } from './utils.js';

function normalizeCommand(raw) {
  if (!raw || typeof raw !== 'object') throw new IntegrationContractError('INVALID_COMMAND', 'El catálogo contiene un comando inválido.');
  const id = Number(raw.id_comando ?? raw.id);
  const name = String(raw.nombre ?? raw.name ?? '').trim();
  if (!Number.isInteger(id) || id <= 0 || !name) {
    throw new IntegrationContractError('INVALID_COMMAND', 'Cada comando requiere ID y nombre válidos.');
  }
  const code = raw.codigo ?? raw.code ?? null;
  return Object.freeze({
    ...raw,
    id,
    id_comando: id,
    code,
    codigo: raw.codigo ?? code,
    name,
    nombre: name,
    available: raw.activo !== false && raw.disponible !== false,
  });
}

function sourceCommands(input) {
  if (Array.isArray(input)) return input;
  if (Array.isArray(input?.all)) return input.all;
  if (input?.byId instanceof Map) return [...input.byId.values()];
  throw new IntegrationContractError('INVALID_CATALOG', 'El catálogo no contiene una lista de comandos.');
}

/**
 * Copia inmutable del catálogo de Control para consumidores externos.
 * Los mapas retornados son nuevos y no exponen los mapas internos.
 */
export class CatalogAdapter {
  constructor(input = []) {
    this.commands = [];
    this.byId = new Map();
    this.byCode = new Map();
    this.byName = new Map();
    this.ambiguousCodes = new Set();
    this.ambiguousNames = new Set();
    if (input) this.setCatalog(input);
  }

  setCatalog(input) {
    const commands = [];
    const byId = new Map();
    const byCode = new Map();
    const byName = new Map();
    this.ambiguousCodes = new Set();
    this.ambiguousNames = new Set();

    for (const raw of sourceCommands(input)) {
      const command = normalizeCommand(raw);
      if (!command.available) continue;
      if (byId.has(command.id)) throw new IntegrationContractError('AMBIGUOUS_COMMAND', `El ID ${command.id} aparece más de una vez.`);
      byId.set(command.id, command);
      commands.push(command);

      const nameKey = normalizeName(command.name);
      if (byName.has(nameKey)) {
        this.ambiguousNames.add(nameKey);
        byName.delete(nameKey);
      } else if (!this.ambiguousNames.has(nameKey)) byName.set(nameKey, command);

      if (command.code !== null && command.code !== undefined && command.code !== '') {
        const codeKey = String(command.code);
        if (byCode.has(codeKey)) {
          this.ambiguousCodes.add(codeKey);
          byCode.delete(codeKey);
        } else if (!this.ambiguousCodes.has(codeKey)) byCode.set(codeKey, command);
      }
    }

    this.commands = Object.freeze(commands);
    this.byId = byId;
    this.byCode = byCode;
    this.byName = byName;
    return this.snapshot();
  }

  snapshot() {
    return {
      all: this.commands.map((command) => ({ ...command })),
      byId: new Map(this.byId),
      byCode: new Map(this.byCode),
      byName: new Map(this.byName),
    };
  }

  list() { return this.commands.map((command) => ({ ...command })); }

  resolveById(id) {
    const command = this.byId.get(Number(id));
    return command || null;
  }

  resolveByCode(code) {
    if (code === null || code === undefined || code === '') return null;
    return this.byCode.get(String(code)) || null;
  }

  resolveByName(name) {
    if (!name) return null;
    return this.byName.get(normalizeName(name)) || null;
  }

  resolve({ commandId = null, code = null, name = null } = {}) {
    const byId = commandId === null || commandId === undefined ? null : this.resolveById(commandId);
    const byCode = code === null || code === undefined || code === '' ? null : this.resolveByCode(code);
    const byName = name ? this.resolveByName(name) : null;
    const candidates = [byId, byCode, byName].filter(Boolean);
    if (!candidates.length) return null;
    const first = candidates[0];
    if (candidates.some((candidate) => candidate.id !== first.id)) {
      throw new IntegrationContractError('AMBIGUOUS_COMMAND', 'La intención identifica comandos distintos.');
    }
    return first;
  }

  toDigitalTwinCatalog() {
    return this.list().map((command) => ({
      id_comando: command.id,
      id: command.id,
      codigo: command.codigo,
      code: command.code,
      nombre: command.name,
      name: command.name,
      activo: true,
    }));
  }
}
