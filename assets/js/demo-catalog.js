/** Combina catálogos ya filtrados por la API sin duplicar demos. */
export function mergeAuthorizedDemos(...catalogs) {
  const result = [];
  const positions = new Map();

  for (const catalog of catalogs) {
    if (!Array.isArray(catalog)) continue;
    for (const demo of catalog) {
      if (!demo || typeof demo !== 'object') continue;
      const id = Number(demo.id_demo ?? demo.id);
      if (!Number.isInteger(id) || id <= 0) continue;
      const existingIndex = positions.get(id);
      if (existingIndex !== undefined) {
        // Retiene una sola fila, incorporando metadatos de la segunda fuente.
        result[existingIndex] = { ...result[existingIndex], ...demo, id_demo: id };
        continue;
      }
      positions.set(id, result.length);
      result.push({ ...demo, id_demo: id });
    }
  }
  return result;
}
