# Mantenimiento de módulos integrados

## Regla de versionado

Cada laboratorio se mantiene en su repositorio original. Un cambio funcional debe actualizar su versión, pasar las pruebas del laboratorio, crear un commit y un tag semántico, y publicarse antes de actualizar el host.

Los cambios de documentación o CI que no cambien el contrato funcional no requieren incrementar la versión. Nunca se deben sustituir los hashes por rutas locales ni por rangos semver para una publicación reproducible.

## Flujo normal

En el repositorio del laboratorio modificado:

\`\`\`powershell
npm ci
npm test
# Ejecutar también el check específico si existe
npm run check
npm run pack:check
git diff --check
git add .
git commit -m "feat: ..."
git tag vX.Y.Z
git push origin main --follow-tags
\`\`\`

Para Vision se usa además \`npm run verify:assets\`; para Motion, Voice y Twin se conservan los scripts específicos existentes.

Después se actualiza \`Proyecto_carrito/front-end/package.json\` y \`package-lock.json\` con el commit exacto de cada dependencia. En el host:

\`\`\`powershell
npm ci
npm test
npm run build
npm run verify:dist
git diff --check
git add package.json package-lock.json docs .github/workflows
git commit -m "feat: update integrated lab dependencies"
git push origin VerREADME
\`\`\`

El workflow de Pages debe terminar correctamente antes de anunciar la URL. Si un cambio es solo de workflow, se publica como commit normal en el laboratorio correspondiente y se vuelve a revisar su ejecución.

## Rollback

1. Identificar el hash estable anterior en este informe o en el historial Git.
2. Cambiar el hash de la dependencia afectada en \`package.json\` y \`package-lock.json\`.
3. Ejecutar \`npm ci\`, \`npm test\`, \`npm run build\` y \`npm run verify:dist\`.
4. Crear un commit normal y hacer push de la rama publicada.
5. Confirmar el nuevo run de Pages y revisar la URL pública.

No usar \`git reset --hard\`, force-push ni borrar tags para corregir una publicación. El rollback debe quedar auditado como un nuevo commit.

## Diagnóstico de publicación

- Si falla \`npm ci\`, comprobar que el hash existe en GitHub y que el lockfile usa \`git+https\` y no una ruta local o una reescritura SSH.
- Si fallan recursos, ejecutar \`npm run verify:assets\` en Vision o \`npm run verify:dist\` en el host.
- Si un WASM devuelve HTML, revisar el artefacto publicado y el \`Content-Type\`; no cambiar el loader para ocultar el problema.
- Si el workflow no puede desplegar Pages, conservar el log y habilitar Pages en la configuración del repositorio con el workflow como fuente. No publicar manualmente desde una carpeta no verificada.
- Si el navegador muestra \`NORM_RECT\`, revisar primero que el recurso WASM cargue y que la cámara tenga permiso; el aviso interno de MediaPipe no implica por sí mismo una regresión.

## Dependencias y seguridad

Los módulos integrados se consumen desde commits públicos fijados. Los paquetes de terceros vendorizados del host permanecen en \`vendor/\` porque forman parte del build reproducible. No añadir \`.env\`, tokens, credenciales, grabaciones privadas ni artefactos generados accidentalmente al commit.

Antes de publicar, revisar:

\`\`\`powershell
git status --short
git diff --check
rg -n --hidden --glob '!node_modules/**' --glob '!.git/**' '(AKIA[0-9A-Z]{16}|api[_-]?key|secret|password|Bearer )' .
\`\`\`

La última búsqueda es una revisión manual de posibles secretos; cualquier coincidencia debe analizarse antes de hacer commit.
