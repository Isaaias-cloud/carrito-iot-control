# DT07 — Mejoras finales responsive, Motion y Monitoreo

## Resultado

DT07 queda implementado en una sola ejecución. Se corrigió el ciclo de activación/diagnóstico de Motion, se reforzó la distribución responsive del host y se incorporó el mismo visor Digital Twin en Monitoreo. No se modificaron backend, AWS, RDS, firmware, CORS, catálogo, Vision, Voice, autenticación ni protocolo WSS.

La única validación que queda a cargo del usuario es la prueba física desde su teléfono Android. Las pruebas automatizadas usan eventos sintéticos y no simulan sensores disponibles en producción.

## Causa identificada en Motion

El módulo integrado se montaba sin solicitar sensores automáticamente. Esto era correcto para no abrir permisos durante el montaje, pero la selección explícita de Motion no propagaba una solicitud de sensores al módulo. En Android, `DeviceOrientationEvent` y `DeviceMotionEvent` requieren contexto seguro y, según el navegador, permiso solicitado desde una interacción del usuario.

La corrección conserva la asignación original de gestos, la calibración, neutral, histéresis, deduplicación, `DETENER`, timeouts y liberación de listeners. La selección explícita de Motion activa sensores con `requestSensors: true`; el montaje sigue siendo pasivo.

## Correcciones de Motion

- `SensorManager` conserva conteos, último evento, listeners, permiso, contexto seguro y estado de error en `diagnostics()`.
- `debugMotion=1` añade un panel opcional con sensores, permisos, eventos, orientación, calibración, movimiento, comando y resultado de publicación.
- Los estados inválidos y la pérdida de sensores se registran antes de invalidar la muestra.
- La activación del host solicita sensores sólo después de la interacción explícita de selección de Motion.
- La desactivación elimina listeners y conserva la detención segura; no hay sensores falsos ni publicación automática.

## Adaptación responsive

Se mantuvo la distribución lateral en escritorio y se conservó el orden vertical en móvil: modalidad, indicadores, controles y gemelo digital. Se añadieron o ajustaron:

- navegación y selector de modalidad con desbordamiento horizontal contenido;
- zonas Motion/Voice/Vision en una columna en portrait;
- visor 3D compacto en móvil y altura adaptable en Monitoreo;
- scroll vertical interno donde el paisaje corto no permite mostrar todo;
- `overflow-x: hidden` y `min-width: 0` para evitar desplazamiento horizontal;
- `safe-area-inset-*` en el contenedor principal y en paisaje;
- controles de detención conservados y accesibles dentro del layout existente.

La tabla y el detalle de la revisión visual están en [evidence/dt07-responsive-visual.md](evidence/dt07-responsive-visual.md). La sesión invitado del entorno agotó tiempo al consultar `/invitado/vehiculos`; no se introdujeron credenciales ni se enviaron comandos para completar artificialmente esa pantalla.

## Digital Twin en Monitoreo

Monitoreo tiene ahora un slot pasivo con el aviso de que representa eventos WSS virtuales y no mediciones físicas. `DigitalTwinModule.mount(container)` reubica el mismo `root` y la misma instancia de `ExcavatorViewer` entre Control y Monitoreo, llamando a `resize()` sin crear otro contexto WebGL.

Al navegar a Monitoreo, el host desactiva la modalidad activa y libera cámara, micrófono o sensores mediante el `ModalityManager`; el visor permanece como observador del `EventBus`. Al volver a Control no se reactivan sensores, cámara o micrófono ni se reproducen comandos anteriores. Continúan siendo únicos la sesión JWT, la renovación, WSS, EventBus, vehículo y catálogo.

## Pruebas y validación

| Proyecto | Resultado DT07 |
| --- | ---: |
| Host | 44/44 `npm test` |
| Motion Lab | 90/90 `npm test` |
| Digital Twin Lab | 47/47 `npm test` |
| Baseline conservado | Vision 172/172 y Voice 40/40 en DT06.8 |
| Total de suites | 393 pruebas conocidas aprobadas |

Además:

- Motion: `npm run check` y `npm run pack:check` aprobados.
- Digital Twin: `npm run build`, `npm run verify:dist` y `npm run pack:check` aprobados.
- Host: `npm run build` y `npm run verify:dist` aprobados en checkout limpio; el checkout de trabajo tuvo un `EPERM` del `dist` bloqueado por Windows y no se tomó como resultado de código.
- `git diff --check` aprobado antes de publicar.
- Se conservaron las regresiones de rotación, ciclos de pala, renovación WSS, detención/reanudación, coordinación J2/J3/J4, pistones y joystick izquierdo.

## Versiones y publicación

- Motion Lab `v0.2.2`, commit `a5b505ac411038ee935b39ed7b47719e6d872bee`.
- Digital Twin Lab `v0.2.2`, commit `c4a2e395172d46ca1b437356e3aa9de37e34fa7a`.
- El host fija ambos commits completos por Git HTTPS en `package.json` y `package-lock.json`; Vision y Voice permanecen fijados a sus versiones DT06.8.
- El workflow existente de GitHub Pages del host se conserva como mecanismo de publicación y ejecuta `npm ci`, pruebas, build y `verify:dist`.

URL pública: <https://isaaias-cloud.github.io/carrito-iot-control/>.

El workflow `Deploy integrated Control Carrito IoT` y el deployment de Pages del commit `191cd51` terminaron en `success`; la URL pública y los recursos estáticos fueron comprobados después del push. No se publica el MP3 privado; los modelos 3D y WASM permanecen incluidos y verificados por `verify:dist`.

## Última prueba Android

1. Abrir el host publicado por HTTPS y seleccionar la unidad autorizada.
2. Elegir **Motion** mediante la interacción explícita; aceptar permisos de movimiento si Android los solicita.
3. Mantener el teléfono quieto durante la calibración neutral.
4. Abrir `?debugMotion=1` si se necesita inspeccionar disponibilidad, permisos, eventos, orientación, calibración y publicación.
5. Inclinar según la dirección indicada y volver a neutral para comprobar `DETENER` y la ausencia de replay.
6. Cambiar de orientación una vez para verificar la invalidación segura y volver a calibrar si el navegador lo solicita.
7. Al navegar a Monitoreo, confirmar que Motion queda inactivo y que el visor sólo observa eventos; no deben reactivarse sensores al regresar a Control.

Esta última prueba debe hacerse con el teléfono real; la emulación del navegador y los eventos de las pruebas no sustituyen la validación física.
