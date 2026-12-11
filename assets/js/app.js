import { APP_CONFIG, ENDPOINTS } from './config.js';
import { ApiError, RestClient, validateCommandList } from './rest-client.js';
import { ControlUI } from './ui.js';
import { commandForCenterAction, commandForJoystickDirection, getStopCommand, indexActiveCommands, validateDemoPayload } from './domain.js';
import { formatCommandLabel, isRecord, safeText } from './utils.js';
import { checkApiHealth, checkRdsHealth, startConnectivityMonitor } from './connectivity.js';
import { NavigationController } from './navigation.js';
import { MonitoringController } from './monitoring.js';
import { VehicleSession } from './vehicle-session.js';
import { websocketUrl } from './config.js';
import { AuthSession } from './auth-session.js';
import { AuthUI } from './auth-ui.js';
import { AdminController } from './admin.js';
import { OwnerExperience } from './owner-experience.js';
import { GuestExperience } from './guest-experience.js';
import { commandPublicationMessage, ManualControlError, publishManualCommand } from './manual-control-policy.js';
import { demoStepCanRenew, normalizeStoredDemoSteps } from './demo-sequence.js';
import { mergeAuthorizedDemos } from './demo-catalog.js';
import { CatalogAdapter } from './catalog-adapter.js';
import { ControlBroker } from './control-broker.js';
import { EventBus } from './event-bus.js';
import { ModalityManager } from './modality-manager.js';
import { SessionContext } from './session-context.js';
import { createDigitalTwinModule } from 'iot-digital-twin-lab';
import { createDigitalTwinVisibility } from './digital-twin-visibility.js';
import { createVisionModule } from 'iot-vision-lab';
import { createVoiceModule } from 'iot-voice-lab';
import { createMotionModule } from 'iot-motion-lab';

const authSession = new AuthSession();
const api = new RestClient({ baseUrl: APP_CONFIG.apiBaseUrl, authSession });

async function interpretVoice({ text, provider = 'groq', vehicleId, signal }) {
  const form = new FormData();
  form.append('text', String(text ?? ''));
  form.append('provider', String(provider));
  form.append('vehicle_id', String(vehicleId));
  return api.request('/voice/interpret', { method: 'POST', body: form, signal });
}
let selectedVehicleId = null;
const vehicleSession = new VehicleSession({
  url: () => selectedVehicleId ? websocketUrl(selectedVehicleId, authSession.getAccessToken()) : null,
  onAuthFailure: () => { if (authSession.isGuest()) authSession.clear(); },
});
const sessionContext = new SessionContext({ authSession, api, vehicleSession });
const catalogAdapter = new CatalogAdapter();
const eventBus = new EventBus({ vehicleSession, sessionContext });
const modalityManager = new ModalityManager();
const controlBroker = new ControlBroker({ sessionContext, catalogAdapter, modalityManager });
eventBus.start();
const digitalTwinModule = createDigitalTwinModule({
  mode: 'integrated',
  services: { sessionContext, eventBus, catalogAdapter },
});
const visionModule = createVisionModule({
  mode: 'integrated',
  services: { sessionContext, eventBus, controlBroker, catalogAdapter, modalityManager },
  options: {
      automaticActivation: true,
      requireCalibration: false,
      requireDeviceConnected: false,
    bundleUrl: `${import.meta.env.BASE_URL}assets/vision/vision_bundle.mjs`,
    wasmFileset: { wasmLoaderPath: `${import.meta.env.BASE_URL}assets/vision/wasm/vision_wasm_internal.js` },
    modelAssetPath: `${import.meta.env.BASE_URL}assets/vision/models/hand_landmarker.task`,
  },
});
const sharedModuleServices = { sessionContext, eventBus, controlBroker, catalogAdapter, modalityManager };
const voiceModule = createVoiceModule({ mode: 'integrated', services: { ...sharedModuleServices, voiceInterpreter: interpretVoice } });
const motionModule = createMotionModule({ mode: 'integrated', services: sharedModuleServices });
modalityManager.register('VISION', visionModule);
modalityManager.register('VOZ', voiceModule);
modalityManager.register('MOTION', motionModule);
globalThis.__CONTROL_INTEGRATION__ = Object.freeze({
  contracts: { sessionContext, eventBus, catalogAdapter, controlBroker, modalityManager },
  modules: { digitalTwin: digitalTwinModule, vision: visionModule, voice: voiceModule, motion: motionModule },
});
const ui = new ControlUI();
const ACTION_PULSE_MS = 500;
const RENOVACION_MANUAL_MS = 500;
let commandIndex = { byName: new Map(), byId: new Map(), all: [] };
let authorizedDemoIndex = new Map();
let vehicleState = { conectado: true };
// Presencia del ESP8266: distinta del WebSocket del navegador y del último
// valor `conectado` enviado con un comando.
let deviceConnected = true;
let wssConnected = false;
let activeRequest = null;
let pendingCommand = null;
let lastCompletedCommand = { id: null, at: 0 };
let demoExecuting = false;
let demoExecutionController = null;
let demoExecutionMode = null;
let actionPulseTimer = null;
let controlModality = 'MANUAL';
// Autorizacion manual sostenida: se renueva mientras el usuario mantiene el control.
let renovacionManualTimer = null;
let comandoManualActivo = null;
// Token opaco devuelto por la API para la ejecución manual actual. El frontend
// no lo inventa: solo lo devuelve en las renovaciones de esa misma ejecución.
let idEjecucionManual = null;
let ultimoIdEjecucion = null;
let renovacionManualActiva = false;
let rechazoRenovacion = false;
// Seguimiento explícito de qué interacción inició un movimiento y si hay una
// ejecución del backend pendiente de cancelar.
const movimientosJoystick = new Set();
let ejecucionBackendActiva = false;
let digitalTwinMountPromise = null;

const digitalTwinSlot = document.getElementById('digital-twin-slot');
const digitalTwinStatus = document.getElementById('digital-twin-status');
const monitorDigitalTwinSlot = document.getElementById('monitor-digital-twin-slot');
const monitorDigitalTwinStatus = document.getElementById('monitor-twin-status');
const digitalTwinAudioButton = document.getElementById('digital-twin-audio');
const digitalTwinAudioStatus = document.getElementById('digital-twin-audio-status');
const digitalTwinVisibility = createDigitalTwinVisibility({
  panels: document.querySelectorAll('[data-digital-twin-panel]'),
  buttons: document.querySelectorAll('[data-digital-twin-toggle]'),
  roots: [document.getElementById('main-content'), document.getElementById('monitor-view')],
  onVisibleChange: (visible) => {
    if (!visible || !digitalTwinModule.mounted) return;
    window.requestAnimationFrame?.(() => digitalTwinModule.resize?.());
  },
});
document.querySelectorAll('[data-digital-twin-toggle]').forEach((button) => {
  button.addEventListener('click', () => digitalTwinVisibility.toggle());
});
const visionZone = document.getElementById('vision-zone');
const visionSlot = document.getElementById('vision-slot');
const visionStartButton = document.getElementById('vision-start-camera');
const visionStopButton = document.getElementById('vision-stop-camera');
const motionZone = document.getElementById('motion-zone');
const motionSlot = document.getElementById('motion-slot');
const voiceZone = document.getElementById('voice-zone');
const voiceSlot = document.getElementById('voice-slot');

function setDigitalTwinStatus(label, state = 'loading') {
  [digitalTwinStatus, monitorDigitalTwinStatus].forEach((element) => {
    if (!element) return;
    element.textContent = label;
    element.dataset.state = state;
  });
}

function digitalTwinTargetSlot() {
  return window.location.hash.replace(/^#/, '') === 'monitor' ? monitorDigitalTwinSlot : digitalTwinSlot;
}

async function mountDigitalTwin(container = digitalTwinTargetSlot()) {
  if (!container) return false;
  if (!digitalTwinMountPromise && !digitalTwinModule.mounted) {
    setDigitalTwinStatus('Cargando modelo…');
    digitalTwinMountPromise = digitalTwinModule.mount(container)
      .then(() => {
        setDigitalTwinStatus('Visor listo');
        return true;
      })
      .catch((error) => {
        setDigitalTwinStatus('Visor no disponible', 'error');
        ui?.toast?.(error.message || 'No se pudo cargar el gemelo digital.', 'error');
        return false;
      });
  }
  const mounted = digitalTwinModule.mounted ? true : await digitalTwinMountPromise;
  if (mounted && digitalTwinModule.container !== container) await digitalTwinModule.mount(container);
  return mounted;
}

async function activateDigitalTwin() {
  const mounted = await mountDigitalTwin(digitalTwinTargetSlot());
  if (!mounted || !selectedVehicleId) {
    if (mounted) setDigitalTwinStatus('Selecciona un vehículo');
    return false;
  }
  try {
    await digitalTwinModule.activate();
    setDigitalTwinStatus('Sincronizado · WSS observador', 'ready');
    return true;
  } catch (error) {
    setDigitalTwinStatus('Esperando sesión del vehículo', 'error');
    ui?.toast?.(error.message || 'No se pudo activar el gemelo digital.', 'error');
    return false;
  }
}

async function deactivateDigitalTwin(reason) {
  await digitalTwinModule.deactivate(reason);
  if (digitalTwinModule.mounted) setDigitalTwinStatus(selectedVehicleId ? 'Visor listo' : 'Selecciona un vehículo');
}

digitalTwinAudioButton?.addEventListener('click', async () => {
  try {
    const enabled = digitalTwinAudioButton.getAttribute('aria-pressed') !== 'true';
    const ready = await digitalTwinModule.setAudioEnabled(enabled);
    if (!ready && enabled) throw new Error('El navegador no permitió activar el audio local.');
    digitalTwinAudioButton.setAttribute('aria-pressed', String(enabled));
    digitalTwinAudioButton.textContent = enabled ? 'Silenciar audio virtual' : 'Activar audio virtual';
    if (digitalTwinAudioStatus) digitalTwinAudioStatus.textContent = enabled ? 'Activo' : 'Silenciado';
  } catch (error) {
    ui?.toast?.(error.message || 'El navegador no permitió activar el audio local.', 'info');
  }
});

async function mountVision() {
  if (!visionSlot || visionModule.mounted) return visionModule.mounted;
  if (!selectedVehicleId || catalogAdapter.list().length === 0) return false;
  try {
    await visionModule.mount(visionSlot);
    return true;
  } catch (error) {
    ui?.toast?.(error.message || 'No se pudo preparar Vision Lab.', 'error');
    return false;
  }
}

async function mountVoice() {
  if (!voiceSlot || voiceModule.mounted) return voiceModule.mounted;
  if (!selectedVehicleId || catalogAdapter.list().length === 0) return false;
  try {
    await voiceModule.mount(voiceSlot);
    return true;
  } catch (error) {
    ui?.toast?.(error.message || 'No se pudo preparar Voice Lab.', 'error');
    return false;
  }
}

async function mountMotion() {
  if (!motionSlot || motionModule.mounted) return motionModule.mounted;
  if (!selectedVehicleId || catalogAdapter.list().length === 0) return false;
  try {
    await motionModule.mount(motionSlot);
    return true;
  } catch (error) {
    ui?.toast?.(error.message || 'No se pudo preparar Motion Lab.', 'error');
    return false;
  }
}

function controlModuleFor(source) {
  return { VISION: visionModule, MOTION: motionModule, VOZ: voiceModule }[source] ?? null;
}

async function setControlModality(nextModality) {
  const next = String(nextModality).toUpperCase();
  if (!['MANUAL', 'VISION', 'MOTION', 'VOZ'].includes(next) || next === controlModality) return true;
  if (next !== 'MANUAL') {
    if (!selectedVehicleId || !wssConnected) {
      ui.toast('Selecciona un vehículo con WSS activo antes de cambiar de modalidad.', 'info');
      return false;
    }
  }
  if (hayTrabajoQueCancelar()) await stopVehicle({ forzar: true });
  const currentSource = controlModality;
  const currentModule = controlModuleFor(currentSource);
  if (currentModule?.active) await modalityManager.deactivate(currentSource, `Cambio a ${next}`);
  if (next === 'MANUAL') {
    await modalityManager.activate('MANUAL');
    controlModality = 'MANUAL';
    [visionZone, motionZone, voiceZone].forEach((zone) => { if (zone) zone.hidden = true; });
    ui.setControlModality('manual');
    return true;
  }
  const target = next === 'VISION' ? visionModule : next === 'MOTION' ? motionModule : voiceModule;
  const mounted = next === 'VISION' ? await mountVision() : next === 'MOTION' ? await mountMotion() : await mountVoice();
  if (!mounted) return false;
  try {
    await target.activate(next === 'MOTION' ? { requestSensors: true } : {});
  } catch (error) {
    ui.toast(error.message || `No se pudo activar ${next}.`, 'error');
    return false;
  }
  controlModality = next;
  visionZone.hidden = next !== 'VISION';
  motionZone.hidden = next !== 'MOTION';
  voiceZone.hidden = next !== 'VOZ';
  ui.setControlModality(next === 'VISION' ? 'gestos' : next === 'MOTION' ? 'motion' : 'voz');
  return true;
}

visionStartButton?.addEventListener('click', async () => {
  try {
    await visionModule.startCamera();
    visionStartButton.disabled = true;
    if (visionStopButton) visionStopButton.disabled = false;
  } catch (error) {
    ui.toast(error.message || 'No se pudo abrir la cámara.', 'error');
  }
});

visionStopButton?.addEventListener('click', () => {
  visionModule.stopCamera();
  visionStartButton.disabled = false;
  visionStopButton.disabled = true;
});

function hayTrabajoQueCancelar() {
  return movimientosJoystick.size > 0 || ejecucionBackendActiva || demoExecuting
    || visionModule.active || motionModule.active || voiceModule.active;
}

const joystickState = {
  left: { pointerId: null, direction: 'neutral' },
  right: { pointerId: null, direction: 'neutral' },
};

function getConnectedFlag() {
  return deviceConnected;
}

function applyDeviceConnection(conectado) {
  deviceConnected = Boolean(conectado);
  sessionContext.setConnectivity({ device: deviceConnected ? 'online' : 'offline' });
  ui.setDeviceConnected(deviceConnected);
  if (!deviceConnected) {
    ui.clearDemoMovement();
    // La presencia física no cancela el control virtual ni la renovación de
    // movimientos; solo las demos conservan su cancelación de seguridad.
    if (ejecucionBackendActiva || demoExecuting) void stopVehicle({ forzar: true });
  } else if (demoExecutionMode === 'frontend') {
    // A virtual demo must stop before a newly connected ESP can receive a
    // later step through the shared REST/WSS path.
    void stopVehicle({ forzar: true });
  }
}

function setBusy(isBusy) {
  ui.setActionButtonsDisabled(isBusy);
}

function cancelActionPulse() {
  if (actionPulseTimer === null) return;
  window.clearTimeout(actionPulseTimer);
  actionPulseTimer = null;
}

function detenerRenovacionManual() {
  if (renovacionManualTimer !== null) {
    window.clearTimeout(renovacionManualTimer);
    renovacionManualTimer = null;
  }
  comandoManualActivo = null;
  idEjecucionManual = null;
  renovacionManualActiva = false;
}

function iniciarRenovacionManual(command) {
  detenerRenovacionManual();
  if (!ultimoIdEjecucion) return;
  comandoManualActivo = command;
  idEjecucionManual = ultimoIdEjecucion;
  renovacionManualActiva = true;
  rechazoRenovacion = false;
  // Bucle secuencial: se agenda la siguiente renovación solo después de que
  // termine la anterior. Así no se solapan solicitudes ni se interpreta un
  // "omitido por solicitud en vuelo" como un rechazo del servidor.
  const renovar = async () => {
    if (!renovacionManualActiva || !comandoManualActivo || !idEjecucionManual || !selectedVehicleId) {
      detenerRenovacionManual();
      return;
    }
    await handleCommandExecution(comandoManualActivo, {
      origen: 'RENOVACION_MANUAL',
      id_ejecucion: idEjecucionManual,
    });
    if (rechazoRenovacion || !renovacionManualActiva) {
      detenerRenovacionManual();
      return;
    }
    renovacionManualTimer = window.setTimeout(renovar, RENOVACION_MANUAL_MS);
  };
  renovacionManualTimer = window.setTimeout(renovar, RENOVACION_MANUAL_MS);
}

function joystickLabel(direction) {
  return direction === 'neutral' ? 'Neutral' : direction.toUpperCase();
}

function setJoystickReadout(joystick, direction) {
  if (joystick === 'left') ui.setLeftDirectionReadout(joystickLabel(direction));
  else ui.setRightDirectionReadout(joystickLabel(direction));
}

function resetJoystickVisual(joystick) {
  if (joystick === 'left') ui.updateLeftJoystickVisual(0, 0);
  else ui.updateRightJoystickVisual(0, 0);
  setJoystickReadout(joystick, 'neutral');
}

async function handleCommandExecution(command, { button = null, isStop = false, origen = 'MANUAL', id_ejecucion = null } = {}) {
  if (!command) {
    ui.toast(isStop ? 'DETENER no está disponible en el catálogo remoto.' : 'Esta función no está disponible en el catálogo remoto.', 'error');
    return false;
  }
  if (activeRequest && !isStop) {
    if (pendingCommand?.command.id_comando === command.id_comando) return pendingCommand.promise;
    // El reenvío debe conservar el origen y el token de ejecución; si se
    // perdieran, una renovación o un cambio de dirección se convertiría en
    // una solicitud MANUAL nueva y dejaría una ejecución sin renovar.
    let resolver;
    const promise = new Promise((resolve) => { resolver = resolve; });
    pendingCommand?.resolve?.(false);
    pendingCommand = { command, button, origen, id_ejecucion, isStop, resolve: resolver, promise };
    return promise;
  }
  if (isStop && activeRequest?.isStop) return false;
  if (!isStop && lastCompletedCommand.id === command.id_comando && Date.now() - lastCompletedCommand.at < 350) return false;
  if (isStop) {
    pendingCommand?.resolve?.(false);
    pendingCommand = null;
    activeRequest?.controller.abort();
  }

  const controller = new AbortController();
  const requestToken = Symbol('command');
  activeRequest = { controller, requestToken, isStop };
  if (button) ui.markButton(button, 'sending');
  setBusy(!isStop);

  try {
    if (!selectedVehicleId) {
      ui.toast('Selecciona una unidad antes de enviar comandos.', 'error');
      return false;
    }
    const response = await publishManualCommand({
      api,
      vehicleId: selectedVehicleId,
      command,
      deviceConnected: getConnectedFlag(),
      origin: origen,
      executionId: id_ejecucion,
      signal: controller.signal,
      authenticated: authSession.isAuthenticated(),
      authorized: Boolean(selectedVehicleId),
      catalogAvailable: commandIndex.all.length > 0,
      wssConnected,
    });
    if (!isRecord(response) || Number(response.id_comando) !== Number(command.id_comando)) {
      throw new Error('La respuesta del comando no coincide con la solicitud.');
    }
    ultimoIdEjecucion = typeof response.id_ejecucion === 'string' ? response.id_ejecucion : null;
    vehicleState = { ...vehicleState, conectado: response.conectado };
    const publication = commandPublicationMessage(response, formatCommandLabel(command.nombre, 'Comando'));
    if (!isStop) lastCompletedCommand = { id: command.id_comando, at: Date.now() };
    if (button) ui.markButton(button, 'accepted');
    ui.toast(publication.message, publication.type);
    return true;
  } catch (error) {
    if (button) ui.markButton(button, 'error');
    if (origen === 'RENOVACION_MANUAL' && error instanceof ApiError
        && [401, 403, 404, 409, 422].includes(error.status)) {
      rechazoRenovacion = true;
    }
    if (!(error instanceof ApiError && error.cause?.name === 'AbortError')) {
      ui.toast(error.message || 'No se pudo enviar el comando.', error instanceof ManualControlError ? 'info' : 'error');
    }
    return false;
  } finally {
    if (activeRequest?.requestToken !== requestToken) return;
    activeRequest = null;
    setBusy(false);
    const next = pendingCommand;
    pendingCommand = null;
    if (next && !next.isStop) {
      window.queueMicrotask(async () => {
        const resultado = await handleCommandExecution(next.command, {
          button: next.button, origen: next.origen, id_ejecucion: next.id_ejecucion, isStop: next.isStop,
        });
        next.resolve?.(resultado);
      });
    } else {
      next?.resolve?.(false);
    }
  }
}

async function stopVehicle({ forzar = false } = {}) {
  cancelActionPulse();
  detenerRenovacionManual();
  ui.clearDemoMovement();
  if (controlModality === 'VISION' && visionModule.active) {
    visionModule.controller?.manualStop?.();
    return true;
  }
  if (controlModality === 'MOTION' && motionModule.active) {
    await motionModule.stop('DETENER Motion', { explicit: true });
    return true;
  }
  if (controlModality === 'VOZ' && voiceModule.active) {
    await voiceModule.stop('DETENER voz');
    return true;
  }
  const demoTrabajo = demoExecuting;
  if (demoExecutionController) {
    demoExecutionController.abort();
    demoExecutionController = null;
  }
  demoExecutionMode = null;
  demoExecuting = false;
  ui.setDemoExecuting(false, 'DEMO detenida.');
  for (const joystick of ['left', 'right']) {
    joystickState[joystick].direction = 'neutral';
    joystickState[joystick].liberado = true;
    resetJoystickVisual(joystick);
  }
  const trabajo = movimientosJoystick.size > 0;
  movimientosJoystick.clear();
  // No generar DETENER redundante: solo si hubo interacción, ejecución del
  // backend o se trata del botón explícito de parada.
  if (!forzar && !trabajo && !ejecucionBackendActiva && !demoTrabajo) return false;
  return handleCommandExecution(getStopCommand(commandIndex), { isStop: true });
}

async function handleCenterActionClick(action) {
  if (controlModality !== 'MANUAL') return false;
  cancelActionPulse();
  detenerRenovacionManual();
  const previousStates = ui.getActionStatesSnapshot();
  ui.toggleActionActive(action);

  const command = commandForCenterAction(commandIndex, action);
  const accepted = await handleCommandExecution(command, { button: ui.actionButtons[action] });
  if (!accepted) {
    ui.restoreActionStates(previousStates);
    return false;
  }

  actionPulseTimer = window.setTimeout(() => {
    actionPulseTimer = null;
    monitoring.registerAutoStop();
    void handleCommandExecution(getStopCommand(commandIndex), { isStop: true });
  }, ACTION_PULSE_MS);
  return true;
}

async function runSelectedDemo() {
  if (controlModality !== 'MANUAL') return;
  if (demoExecuting) return;
  if (!wssConnected) {
    ui.toast('WSS no disponible; la DEMO no se ejecutó.', 'info');
    return;
  }
  const demoId = ui.demoSelect?.value;
  if (!demoId) {
    ui.toast('Selecciona una DEMO antes de ejecutarla.', 'error');
    return;
  }

  let payload;
  try {
    payload = validateDemoPayload(demoId, selectedVehicleId);
  } catch (error) {
    ui.toast(error.message || 'La DEMO seleccionada no es válida.', 'error');
    return;
  }

  demoExecuting = true;
  ejecucionBackendActiva = deviceConnected;
  demoExecutionMode = deviceConnected ? 'backend' : 'frontend';
  demoExecutionController = deviceConnected ? null : new AbortController();
  const selectedOption = ui.demoSelect?.selectedOptions?.[0];
  const demoLabel = safeText(selectedOption?.textContent, `DEMO #${payload.id_demo}`);
  ui.setDemoExecuting(true, `Ejecutando ${demoLabel}`);

  try {
    if (deviceConnected) {
      const response = await api.executeDemo(payload);
      const details = [];
      if (isRecord(response) && response.total_movimientos !== undefined) {
        details.push(`total de movimientos: ${safeText(response.total_movimientos)}`);
      }
      if (isRecord(response) && response.movimientos_ejecutados !== undefined) {
        details.push(`ejecutados: ${safeText(response.movimientos_ejecutados)}`);
      }
      ui.toast(`${demoLabel} aceptada por la API${details.length ? ` · ${details.join(' · ')}` : '.'}`, 'success');
    } else {
      const steps = await loadStoredDemoSteps(payload.id_demo);
      await playStoredDemo(steps, demoExecutionController.signal);
      ui.toast(`${demoLabel} reproducida en el gemelo digital mediante REST → WSS.`, 'success');
    }
  } catch (error) {
    if (error?.name !== 'AbortError') ui.toast(error?.message || 'No se pudo ejecutar la DEMO.', 'error');
  } finally {
    demoExecutionController = null;
    demoExecutionMode = null;
    demoExecuting = false;
    ejecucionBackendActiva = false;
    ui.setDemoExecuting(false, 'La DEMO terminó o no pudo ejecutarse.');
  }
}

async function loadStoredDemoSteps(demoId) {
  const demo = authorizedDemoIndex.get(Number(demoId));
  const isPrivateDemo = String(demo?.alcance || '').toUpperCase() === 'USUARIO';
  const payload = isPrivateDemo
    ? await api.getOwnerDemoMovements(demoId)
    : await api.getCompanyDemoMovements(demoId);
  return normalizeStoredDemoSteps(payload, commandIndex);
}

function demoAbortError() {
  return new DOMException('La DEMO fue cancelada.', 'AbortError');
}

function assertDemoCanContinue(signal) {
  if (signal?.aborted) throw demoAbortError();
  if (!wssConnected) throw new Error('La DEMO se detuvo porque WSS no está disponible.');
  if (deviceConnected) throw new Error('La DEMO virtual se detuvo porque el ESP volvió a conectarse.');
}

function waitWithSignal(durationMs, signal) {
  if (durationMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      callback();
    };
    const timer = window.setTimeout(() => finish(resolve), durationMs);
    const abort = () => {
      window.clearTimeout(timer);
      finish(() => reject(demoAbortError()));
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}

async function publishDemoStep(command, signal) {
  assertDemoCanContinue(signal);
  const response = await publishManualCommand({
    api,
    vehicleId: selectedVehicleId,
    command,
    deviceConnected: false,
    origin: 'DEMO',
    signal,
    authenticated: authSession.isAuthenticated(),
    authorized: Boolean(selectedVehicleId),
    catalogAvailable: commandIndex.all.length > 0,
    wssConnected,
  });
  if (!isRecord(response) || Number(response.id_comando) !== Number(command.id_comando)) {
    throw new Error('La respuesta de un paso DEMO no coincide con el catálogo.');
  }
  return response;
}

async function holdStoredStep(step, signal) {
  let remaining = step.durationMs;
  const canRenew = demoStepCanRenew(step.command);
  const renewalMs = Math.max(250, Math.min(1000, Math.floor(step.durationMs / 2)));
  while (remaining > 0) {
    const waitMs = canRenew ? Math.min(remaining, renewalMs) : remaining;
    await waitWithSignal(waitMs, signal);
    remaining -= waitMs;
    if (remaining > 0) await publishDemoStep(step.command, signal);
  }
}

async function playStoredDemo(steps, signal) {
  const stopCommand = getStopCommand(commandIndex);
  if (!stopCommand) throw new Error('DETENER no está disponible en el catálogo autorizado.');
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    await publishDemoStep(step.command, signal);
    ui.showDemoMovement({
      demoId: step.id_demo,
      step: index + 1,
      total: steps.length,
      commandName: step.command.nombre,
      durationMs: step.durationMs,
      pauseMs: step.pauseMs,
    });
    await holdStoredStep(step, signal);
    if (step.pauseMs > 0 && index < steps.length - 1) {
      // Existing backend demo execution also sends DETENER at pause
      // boundaries. This is a transport safety boundary, not a new stored
      // movement or an invented demo step.
      await publishDemoStep(stopCommand, signal);
      await waitWithSignal(step.pauseMs, signal);
    }
  }
  if (Number(steps.at(-1).command.codigo) !== 0) await publishDemoStep(stopCommand, signal);
}

async function runSelectedMovimiento() {
  if (controlModality !== 'MANUAL') return;
  if (!selectedVehicleId) {
    ui.toast('Selecciona una unidad antes de ejecutar movimientos.', 'error');
    return;
  }
  const movimientoId = ui.movimientoSelect?.value;
  if (!movimientoId) {
    ui.toast('Selecciona un movimiento antes de ejecutarlo.', 'error');
    return;
  }
  ejecucionBackendActiva = true;
  try {
    const response = await api.executeMovimiento(movimientoId);
    ui.toast(
      `${safeText(response?.codigo, '?')} ejecutado · ${safeText(response?.duracion_ms, '?')} ms · paro automático programado`
      + (response?.entregado === false ? ' · no entregado (sin dispositivo)' : ''),
      response?.entregado === false ? 'error' : 'success',
    );
  } catch (error) {
    ui.toast(error?.message || 'No se pudo ejecutar el movimiento.', 'error');
  } finally {
    ejecucionBackendActiva = false;
  }
}

async function applyJoystickDirection(joystick, direction) {
  if (controlModality !== 'MANUAL') return;
  cancelActionPulse();
  const state = joystickState[joystick];
  if (state.direction === direction) return;
  state.direction = direction;
  setJoystickReadout(joystick, direction);
  if (direction === 'neutral') {
    movimientosJoystick.delete(joystick);
    detenerRenovacionManual();
    return;
  }
  const command = commandForJoystickDirection(commandIndex, joystick, direction);
  if (!command) {
    ui.toast(`No existe un comando de ${joystick === 'left' ? 'movimiento' : 'pala'} para ${joystickLabel(direction)} en el catálogo remoto.`, 'error');
    return;
  }
  const aceptado = await handleCommandExecution(command);
  if (aceptado) {
    movimientosJoystick.add(joystick);
    iniciarRenovacionManual(command);
  } else {
    movimientosJoystick.delete(joystick);
    detenerRenovacionManual();
  }
}

function directionFromPointer(element, event) {
  const rect = element.getBoundingClientRect();
  const dx = event.clientX - (rect.left + rect.width / 2);
  const dy = event.clientY - (rect.top + rect.height / 2);
  const distance = Math.hypot(dx, dy);
  const deadZone = rect.width * 0.16;
  const maxDistance = rect.width * 0.3;
  if (distance <= deadZone) return { direction: 'neutral', x: 0, y: 0 };
  const ratio = Math.min(distance, maxDistance) / Math.max(distance, 1);
  return {
    direction: Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'down' : 'up'),
    x: dx * ratio,
    y: dy * ratio,
  };
}

function updateJoystickFromPointer(joystick, event) {
  const element = joystick === 'left' ? ui.leftJoystick : ui.rightJoystick;
  const result = directionFromPointer(element, event);
  if (joystick === 'left') ui.updateLeftJoystickVisual(result.x, result.y);
  else ui.updateRightJoystickVisual(result.x, result.y);
  applyJoystickDirection(joystick, result.direction);
}

function releaseJoystick(joystick, pointerId = null) {
  const state = joystickState[joystick];
  if (pointerId !== null && state.pointerId !== pointerId) return;
  if (state.liberado) return;
  state.liberado = true;
  const element = joystick === 'left' ? ui.leftJoystick : ui.rightJoystick;
  const capturedPointer = state.pointerId;
  state.pointerId = null;
  if (capturedPointer !== null && element?.hasPointerCapture?.(capturedPointer)) element.releasePointerCapture(capturedPointer);
  resetJoystickVisual(joystick);
  detenerRenovacionManual();
  // Solo se envía DETENER si este joystick inició realmente una acción.
  if (movimientosJoystick.has(joystick)) void stopVehicle();
  else movimientosJoystick.delete(joystick);
}

function setupPointerJoystick(joystick) {
  const element = joystick === 'left' ? ui.leftJoystick : ui.rightJoystick;
  if (!element) return;
  element.addEventListener('pointerdown', (event) => {
    const state = joystickState[joystick];
    if (state.pointerId !== null) return;
    event.preventDefault();
    state.pointerId = event.pointerId;
    state.liberado = false;
    element.setPointerCapture?.(event.pointerId);
    updateJoystickFromPointer(joystick, event);
  });
  element.addEventListener('pointermove', (event) => {
    if (joystickState[joystick].pointerId === event.pointerId) updateJoystickFromPointer(joystick, event);
  });
  element.addEventListener('pointerup', (event) => releaseJoystick(joystick, event.pointerId));
  element.addEventListener('pointercancel', (event) => releaseJoystick(joystick, event.pointerId));
  element.addEventListener('lostpointercapture', (event) => releaseJoystick(joystick, event.pointerId));
}

function setupControls() {
  setupPointerJoystick('left');
  setupPointerJoystick('right');
  ui.stopButton?.addEventListener('click', () => { void stopVehicle({ forzar: true }); });
  ui.demoSelect?.addEventListener('change', () => ui.setDemoSelectionReady(Boolean(ui.demoSelect.value)));
  ui.runDemoButton?.addEventListener('click', () => { void runSelectedDemo(); });
  ui.movimientoSelect?.addEventListener('change', () => ui.setMovimientoSelectionReady(Boolean(ui.movimientoSelect.value)));
  ui.runMovimientoButton?.addEventListener('click', () => { void runSelectedMovimiento(); });
  ui.modalityManualButton?.addEventListener('click', () => { void setControlModality('MANUAL'); });
  ui.modalityVisionButton?.addEventListener('click', () => { void setControlModality('VISION'); });
  ui.modalityMotionButton?.addEventListener('click', () => { void setControlModality('MOTION'); });
  ui.modalityVoiceButton?.addEventListener('click', () => { void setControlModality('VOZ'); });
  Object.entries(ui.actionButtons).forEach(([action, button]) => {
    button?.addEventListener('click', () => { void handleCenterActionClick(action); });
  });
  window.addEventListener('blur', () => {
    detenerRenovacionManual();
    if (visionModule.active) visionModule.controller?.onVisibilityHidden?.();
    if (hayTrabajoQueCancelar()) void stopVehicle().catch((error) => ui.toast(error.message || 'No se pudo detener el control.', 'error'));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      detenerRenovacionManual();
      if (visionModule.active) visionModule.controller?.onVisibilityHidden?.();
      if (hayTrabajoQueCancelar()) void stopVehicle().catch((error) => ui.toast(error.message || 'No se pudo detener el control.', 'error'));
    }
  });
}

async function loadVehicleData(vehicleId = selectedVehicleId) {
  if (!vehicleId) return;
  const [vehicleResult, commandsResult, stateResult, demosResult, movimientosResult] = await Promise.allSettled([
    api.request(ENDPOINTS.vehicle(vehicleId)),
    api.request(ENDPOINTS.commands(vehicleId)),
    api.request(ENDPOINTS.state(vehicleId)),
    loadAuthorizedDemos(vehicleId),
    api.getMovimientos(vehicleId),
  ]);
  if (vehicleResult.status === 'fulfilled' && isRecord(vehicleResult.value)) {
    ui.setIdentity({ name: vehicleResult.value.nombre, id: vehicleResult.value.id_vehiculo, studentName: APP_CONFIG.studentName });
  }
  if (commandsResult.status === 'fulfilled' && validateCommandList(commandsResult.value)) {
    try {
      commandIndex = indexActiveCommands(commandsResult.value, vehicleId);
      catalogAdapter.setCatalog(commandsResult.value);
      sessionContext.setCatalog(catalogAdapter.snapshot());
      monitoring.setCommandIndex(commandIndex);
      ui.setActionButtonsDisabled(false);
    } catch (error) { ui.toast(error.message, 'error'); }
  } else {
    ui.toast('No se pudo cargar el catálogo de comandos.', 'error');
  }
  if (stateResult.status === 'fulfilled' && isRecord(stateResult.value)) vehicleState = stateResult.value;
  if (demosResult.status === 'fulfilled' && demosResult.value?.state === 'available') {
    const demos = demosResult.value.demos;
    authorizedDemoIndex = new Map(demos.map((demo) => [Number(demo.id_demo), demo]));
    if (ui.renderDemoOptions(demos, { state: demos.length ? 'available' : 'empty' }) === 0) ui.toast('No hay DEMOs disponibles para este vehículo.', 'info');
  } else {
    authorizedDemoIndex = new Map();
    const state = demosResult.status === 'fulfilled' ? demosResult.value.state : 'error';
    const message = (demosResult.status === 'fulfilled' ? demosResult.value.message : '')
      || (state === 'empty' ? 'No hay DEMOs almacenadas para este vehículo.' : 'Error al consultar las DEMOs almacenadas.');
    ui.renderDemoOptions([], { state, message });
    ui.toast(message, state === 'empty' ? 'info' : 'error');
  }
  if (movimientosResult.status === 'fulfilled' && Array.isArray(movimientosResult.value)) {
    ui.renderMovimientoOptions(movimientosResult.value, { state: movimientosResult.value.length ? 'available' : 'empty' });
  } else {
    const state = movimientosResult.reason?.status === 401 || movimientosResult.reason?.status === 403 ? 'unauthorized' : 'error';
    const message = state === 'unauthorized' ? 'No tienes autorización para consultar los movimientos.' : 'Error al consultar los movimientos almacenados.';
    ui.renderMovimientoOptions([], { state, message });
    ui.toast(message, 'error');
  }
}

async function loadAuthorizedDemos(vehicleId) {
  const roles = Array.isArray(authSession.profile?.roles) ? authSession.profile.roles : [];
  const requests = [api.getDemos(vehicleId)];
  // /me/demos ya aplica la autorización del propietario. No se consulta para
  // ADMIN, porque esa ruta no representa sus demos privadas.
  if (roles.includes('USUARIO')) requests.push(api.getOwnerDemos(vehicleId));

  const results = await Promise.allSettled(requests);
  const catalogs = results
    .filter((result) => result.status === 'fulfilled' && Array.isArray(result.value))
    .map((result) => result.value);
  const demos = mergeAuthorizedDemos(...catalogs);
  if (demos.length > 0) return { state: 'available', demos };

  const hasAuthorizationFailure = results.some((result) => (
    result.status === 'rejected' && [401, 403].includes(result.reason?.status)
  ));
  const hasSuccessfulCatalog = catalogs.length > 0;
  if (hasSuccessfulCatalog) return { state: 'empty', demos: [] };
  if (hasAuthorizationFailure) {
    return { state: 'unauthorized', demos: [], message: 'No tienes autorización para consultar las DEMOs de este vehículo.' };
  }
  return { state: 'error', demos: [], message: 'Error al consultar las DEMOs almacenadas.' };
}

async function checkApiAndLoadData() {
  if (await checkApiHealth(api, ui)) await loadVehicleData();
}

function handleWsState({ state, detail }) {
  if (state === 'disconnected') detenerRenovacionManual();
  if (state === 'disconnected') visionModule.controller?.onWsError?.();
  if (state === 'disconnected' && demoExecutionMode === 'frontend') void stopVehicle({ forzar: true });
  wssConnected = state === 'online';
  ui.setWssConnected(wssConnected);
  const states = {
    online: { state: 'online', label: 'WSS OK' },
    connecting: { state: 'checking', label: detail === 'Reconectando…' ? 'WSS ↻' : 'WSS…' },
    disconnected: { state: 'offline', label: 'WSS OFF' },
  };
  ui.setStatus('ws', { ...(states[state] ?? states.disconnected), detail });
}

function handleWsMessage(message) {
  if (isRecord(message) && message.id_vehiculo !== undefined && Number(message.id_vehiculo) !== Number(selectedVehicleId)) return;
  // Sólo los eventos explícitos de presencia de hardware cambian el estado
  // físico. El eco de un comando (nuevo_movimiento) NO es presencia del ESP.
  if (isRecord(message)) {
    if (message.event === 'estado_ack') {
      ui.toast(
        message.valido
          ? `Firmware confirmó código ${message.registro?.codigo ?? '?'} (secuencia ${message.registro?.secuencia ?? '?'}).`
          : `ACK no válido: ${message.motivo || 'desconocido'}.`,
        message.valido ? 'info' : 'error',
      );
      return;
    }
    if (message.event === 'device_connected' || message.event === 'device_disconnected') {
      applyDeviceConnection(message.conectado === true);
    } else if (typeof message.device_conectado === 'boolean') {
      applyDeviceConnection(message.device_conectado);
    } else if (message.event === 'estado_actual' && typeof message.conectado === 'boolean') {
      vehicleState = { ...vehicleState, conectado: message.conectado };
    }
  }
  if (
    isRecord(message)
    && message.event === 'nuevo_movimiento'
    && String(message.origen ?? '').toUpperCase() === 'DEMO'
  ) {
    const catalogCommandName = commandIndex.byId.get(Number(message.id_comando))?.nombre;
    ui.showDemoMovement({
      demoId: message.id_demo,
      step: message.paso,
      total: message.total,
      commandName: formatCommandLabel(message.comando, catalogCommandName || `Movimiento #${message.id_comando}`),
      durationMs: message.duracion_ms,
      pauseMs: message.pausa_ms,
    });
  }
  ui.renderEvent(message);
}

function startWebSocket() {
  eventBus.subscribe({
    onStateChange: handleWsState,
    onMessage: handleWsMessage,
    onError: () => ui.toast('WebSocket WSS reportó un error; se intentará reconectar.', 'error'),
  });
  if (selectedVehicleId) vehicleSession.connect();
}

async function selectVehicle(vehicleId) {
  const nextVehicleId = Number(vehicleId);
  if (!Number.isInteger(nextVehicleId) || nextVehicleId <= 0) {
    await setControlModality('MANUAL');
    if (visionModule.mounted) await visionModule.dispose();
    if (voiceModule.mounted) await voiceModule.dispose();
    if (motionModule.mounted) await motionModule.dispose();
    await deactivateDigitalTwin('vehículo no seleccionado');
    selectedVehicleId = null;
    sessionContext.setSelectedVehicle(null);
    vehicleSession.disconnect();
    ui.setActionButtonsDisabled(true);
    monitoring.setVehicle(0);
    return;
  }
  if (selectedVehicleId === nextVehicleId) return;
  cancelActionPulse();
  if (selectedVehicleId) await stopVehicle();
  await setControlModality('MANUAL');
  if (visionModule.mounted) await visionModule.dispose();
  if (voiceModule.mounted) await voiceModule.dispose();
  if (motionModule.mounted) await motionModule.dispose();
  await deactivateDigitalTwin('cambio de vehículo');
  vehicleSession.disconnect();
  selectedVehicleId = nextVehicleId;
  sessionContext.setSelectedVehicle(selectedVehicleId, { catalog: null });
  ui.setActionButtonsDisabled(true);
  monitoring.setVehicle(selectedVehicleId);
  ui.setIdentity({ id: selectedVehicleId, studentName: APP_CONFIG.studentName });
  await loadVehicleData(selectedVehicleId);
  await mountVision();
  await activateDigitalTwin();
  vehicleSession.connect();
}

async function handleViewChange(view) {
  if (!authSession.isAuthenticated() || !selectedVehicleId) return;
  if (view === 'monitor' && controlModality !== 'MANUAL') await setControlModality('MANUAL');
  const mounted = await mountDigitalTwin(view === 'monitor' ? monitorDigitalTwinSlot : digitalTwinSlot);
  if (mounted && !digitalTwinModule.active) await activateDigitalTwin();
}

const navigation = new NavigationController({
  links: document.querySelectorAll('[data-view-link]'),
  views: document.querySelectorAll('[data-view]'),
  skipLink: document.querySelector('.skip-link'),
  onViewChange: (view) => { void handleViewChange(view); },
});
const monitoring = new MonitoringController({ api, session: eventBus, vehicleId: 0 });
const admin = new AdminController({ api });
let guestExperience;
const ownerExperience = new OwnerExperience({
  api,
  onVehicleSelected: selectVehicle,
  onCommandsChanged: (commands) => {
    if (!selectedVehicleId || !validateCommandList(commands)) return;
    commandIndex = indexActiveCommands(commands, selectedVehicleId);
    catalogAdapter.setCatalog(commands);
    sessionContext.setCatalog(catalogAdapter.snapshot());
    monitoring.setCommandIndex(commandIndex);
  },
});
const authUi = new AuthUI({
  session: authSession,
  api,
  onAuthenticated: startAuthenticated,
  onLogout: () => window.location.reload(),
  onGuest: () => { void guestExperience?.open(); },
});

guestExperience = new GuestExperience({
  api,
  session: authSession,
  onAuthenticated: (profile) => { authUi.close(); startAuthenticated(profile); },
});

let applicationStarted = false;

async function startAuthenticated(profile) {
  if (applicationStarted) return;
  applicationStarted = true;
  const roles = Array.isArray(profile?.roles) ? profile.roles : [];
  sessionContext.setProfile(profile);
  if (roles.includes('INVITADO')) selectedVehicleId = authSession.getGuestVehicleId();
  const allowedViews = roles.includes('ADMIN') ? ['control', 'monitor', 'admin'] : ['control', 'monitor'];
  navigation.setAllowedViews(allowedViews);
  authUi.renderProfile(profile);
  admin.setVisible(roles.includes('ADMIN'));
  admin.init();
  ui.setIdentity({ id: selectedVehicleId || '—', studentName: APP_CONFIG.studentName });
  applyDeviceConnection(false);
  ui.setActionButtonsDisabled(true);
  ui.setStatus('ws', { state: 'checking', label: 'WSS…', detail: 'Abriendo sesión WSS real…' });
  ui.setStatus('api', { state: 'checking', label: 'API…', detail: 'Comprobando API…' });
  navigation.init();
  monitoring.init({ load: false });
  setupControls();
  await mountDigitalTwin();
  if (selectedVehicleId) await activateDigitalTwin();
  startWebSocket();
  startConnectivityMonitor({ api, ui });
  void checkRdsHealth(api, ui);
  void checkApiHealth(api, ui, { notify: false });
  if (roles.includes('USUARIO') || roles.includes('ADMIN')) ownerExperience.init(profile);
  if (roles.includes('INVITADO') && selectedVehicleId) {
    guestExperience.activate(authSession.tokens);
    void loadVehicleData(selectedVehicleId).then(() => mountVision());
  }
  if (roles.includes('ADMIN')) void admin.load();
}

authSession.addEventListener('expired', () => {
  detenerRenovacionManual();
  vehicleSession.disconnect();
  ui.setActionButtonsDisabled(true);
  window.location.reload();
});

authUi.init();
guestExperience.init();
void authUi.restore().then((restored) => {
  if (restored) startAuthenticated(authSession.profile);
  else authUi.open();
});
