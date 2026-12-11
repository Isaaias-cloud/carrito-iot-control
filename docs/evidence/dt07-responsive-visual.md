# Evidencia visual DT07

La revisión se realizó con el navegador real mediante emulación de viewport al 100 % y con `debugMotion=1`. No se introdujeron credenciales ni se enviaron comandos.

## Viewports revisados

| Perfil | Viewport | Resultado DOM/CSS | Captura |
| --- | ---: | --- | --- |
| Android pequeño | 360 × 800 | `scrollWidth=360`, `clientWidth=360`, `overflow-x:hidden`; diálogo adaptable de 322 px | Emitida en la sesión de revisión |
| Android estándar | 412 × 915 | `scrollWidth=412`, `clientWidth=412`, diálogo de 374 px | Emitida en la sesión de revisión |
| iPhone | 390 × 844 | `scrollWidth=390`, `clientWidth=390`, diálogo de 352 px | Emitida en la sesión de revisión |
| Teléfono horizontal | 844 × 390 | `scrollWidth=844`, `clientWidth=844`, diálogo con scroll vertical | Emitida en la sesión de revisión |
| Tablet | 768 × 1024 | `scrollWidth=768`, `clientWidth=768`, diálogo de 420 px | Emitida en la sesión de revisión |
| Escritorio | 1366 × 768 | `scrollWidth=1366`, `clientWidth=1366`, diálogo de 420 px | Emitida en la sesión de revisión |
| Full HD | 1920 × 1080 | `scrollWidth=1920`, `clientWidth=1920`, diálogo de 420 px | Emitida en la sesión de revisión |

La consola del navegador no informó errores ni advertencias durante la revisión. También se comprobó el estado de invitado; el endpoint `/invitado/vehiculos` agotó tiempo en el entorno de validación, por lo que no se usaron credenciales reales ni se presentó esa pantalla como sesión autenticada.

Las pantallas autenticadas conservan pruebas de contrato y navegación en `tests/`; la validación visual de los datos físicos queda fuera de esta evidencia y requiere la sesión autorizada del usuario.
