# DT08 — Optimización móvil y visibilidad del Digital Twin

## Alcance

Se completó únicamente el host `Proyecto_carrito/front-end`. Motion, Vision, Voice, backend, AWS, RDS, firmware, autenticación y los demás laboratorios no fueron modificados.

## Cambios

- Se reforzó el layout responsive del host para evitar desbordamiento horizontal en vistas autenticadas, con atención a teléfonos pequeños, orientación horizontal, safe areas y controles táctiles.
- Control y Monitoreo incorporan un botón accesible para ocultar o mostrar el Gemelo Digital.
- La preferencia visual se conserva en `localStorage` bajo `control.digitalTwin.visibility`; no contiene credenciales.
- Ocultar elimina el canvas, el pie y el espacio visual del panel, y permite que la modalidad activa use el área disponible. El botón permanece visible.
- Mostrar solicita el reajuste del canvas si el módulo expone `resize()`.
- Se conserva una sola instancia del Digital Twin, su montaje reubicable, el audio, el estado y el procesamiento WSS. No se añade ningún listener de WSS ni se modifica la lógica de Motion.

## Validación

La validación final se ejecuta con `npm ci`, `npm test`, `npm run build` y `npm run verify:dist`. También se revisan `git diff --check`, GitHub Actions, Pages y la URL pública del host.

La corrección física de distribución móvil queda documentada en `docs/dt08.1-correccion-superposiciones-moviles.md`.
