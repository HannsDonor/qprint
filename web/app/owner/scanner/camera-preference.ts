const cameraAutoStartKey = "qprint-counter-camera-auto-start";
let unsavedPreference: boolean | undefined;

export function shouldAutoStartCamera(storage?: Pick<Storage, "getItem">) {
  if (unsavedPreference !== undefined) return unsavedPreference;
  try { return storage?.getItem(cameraAutoStartKey) !== "off"; } catch { return true; }
}

export function rememberCameraAutoStart(enabled: boolean, storage?: Pick<Storage, "setItem">) {
  unsavedPreference = enabled;
  if (!storage) return;
  try {
    storage.setItem(cameraAutoStartKey, enabled ? "on" : "off");
    unsavedPreference = undefined;
  } catch { /* Keep the preference for navigation in this tab. */ }
}
