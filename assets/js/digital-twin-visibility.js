export const DIGITAL_TWIN_VISIBILITY_KEY = 'control.digitalTwin.visibility';

function readVisibility(storage) {
  try {
    return storage?.getItem(DIGITAL_TWIN_VISIBILITY_KEY) !== 'hidden';
  } catch {
    return true;
  }
}

export function createDigitalTwinVisibility({ storage = globalThis.localStorage, panels = [], buttons = [], roots = [], onVisibleChange } = {}) {
  const panelList = Array.from(panels ?? []);
  const buttonList = Array.from(buttons ?? []);
  const rootList = Array.from(roots ?? []);
  let visible = readVisibility(storage);

  function render(nextVisible) {
    visible = Boolean(nextVisible);
    panelList.forEach((panel) => panel?.classList?.toggle('is-hidden', !visible));
    rootList.forEach((root) => {
      if (root) root.dataset.twinVisible = String(visible);
    });
    buttonList.forEach((button) => {
      if (!button) return;
      button.setAttribute('aria-pressed', String(visible));
      button.textContent = visible ? 'Ocultar gemelo' : 'Mostrar gemelo';
    });
    onVisibleChange?.(visible);
    return visible;
  }

  function apply(nextVisible, { persist = true } = {}) {
    const next = render(nextVisible);
    if (persist) {
      try {
        storage?.setItem(DIGITAL_TWIN_VISIBILITY_KEY, next ? 'visible' : 'hidden');
      } catch {
        // La preferencia visual no debe bloquear el control si el storage está bloqueado.
      }
    }
    return next;
  }

  render(visible);
  return { apply, toggle: () => apply(!visible), isVisible: () => visible };
}
