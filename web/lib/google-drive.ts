import type { PrintColor } from "./print-colors";
import type { PrintOrientation } from "./print-pdf";

const identityScript = "https://accounts.google.com/gsi/client";
const driveScope = "https://www.googleapis.com/auth/drive.file";
const appDataScope = "https://www.googleapis.com/auth/drive.appdata";
const driveOrigin = "https://www.googleapis.com";
const uploadPath = "/upload/drive/v3/files";
const filesPath = `${driveOrigin}/drive/v3/files`;
const privateFolder = "appDataFolder";
const manifestPrefix = "qprint-order-";

type GoogleOAuth = {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (response: { access_token?: string; scope?: string; error?: string }) => void;
    error_callback: (error: { type: string }) => void;
  }): { requestAccessToken(config: { prompt: string }): void };
};

export type DriveSaveBatch = {
  accountId?: string;
  fileIds?: string[];
  savedCount: number;
};

export type DriveAccount = { id: string; email: string; token: string };
export type BackupPrintMode = "automatic" | PrintColor;
export type BackupFileChoices = { paper?: string; layout?: PrintOrientation | ""; copies?: number; mode?: BackupPrintMode };
export type BackupFileSettings = {
  pageCount: number;
  pageRanges: { start: number; end: number }[];
  choices: BackupFileChoices;
  colors: Record<number, PrintColor>;
};
type BackupSettings = { paper: string | null; orientation: PrintOrientation | null; copies: number; mode: BackupPrintMode };
export type RestoredDriveOrder = { settings: BackupSettings; files: { source: File; settings: BackupFileSettings }[] };
export type DriveBackupInput = RestoredDriveOrder & { jobCode: string; qrToken: string; expiresAt: string };
export type DriveOrderEntry = { id: string; jobCode: string; createdAt: string };
type DriveBackupFile = { id: string; name: string; size: number; mimeType: string; settings: BackupFileSettings };
export type DriveOrderBackup = Omit<DriveBackupInput, "files"> & { version: 1; files: DriveBackupFile[] };

export class DriveAccessExpired extends Error {}

function getGoogleOAuth() {
  return (window as Window & { google?: { accounts?: { oauth2?: GoogleOAuth } } })
    .google?.accounts?.oauth2;
}

let identityLoad: Promise<void> | undefined;

export function loadGoogleDriveClient(): Promise<void> {
  if (getGoogleOAuth()?.initTokenClient) return Promise.resolve();

  identityLoad ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = identityScript;
    script.async = true;

    const timer = window.setTimeout(fail, 15_000);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error("Could not load Google Drive. Check your connection and try again."));
    }

    script.addEventListener("error", fail, { once: true });
    script.addEventListener("load", () => {
      if (!getGoogleOAuth()?.initTokenClient) return fail();
      window.clearTimeout(timer);
      resolve();
    }, { once: true });
    document.head.append(script);
  }).catch((error: unknown) => {
    identityLoad = undefined;
    throw error;
  });

  return identityLoad;
}

// Start the popup before yielding so the browser sees the click as its trigger.
export function requestGoogleDriveToken(clientId: string, signal: AbortSignal, purpose: "copy" | "backup" = "copy"): Promise<string> {
  const scope = purpose === "backup" ? appDataScope : driveScope;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();

    function cleanup() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }

    function fail(message: string) {
      cleanup();
      reject(new Error(message));
    }

    function onAbort() {
      cleanup();
      reject(signal.reason);
    }

    const timer = window.setTimeout(() => fail("Google authorization timed out. Try again."), 120_000);
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      const oauth = getGoogleOAuth();
      if (!oauth) return fail("Google Drive could not start. Try again.");

      oauth.initTokenClient({
        client_id: clientId,
        scope,
        include_granted_scopes: false,
        callback: (response) => {
          if (response.error === "access_denied") return fail("Google Drive access was declined.");
          if (response.error || !response.access_token) return fail("Could not connect to Google Drive. Try again.");
          if (!response.scope?.split(/\s+/).includes(scope)) {
            return fail("Allow QPrint to access its files in Google Drive, then try again.");
          }
          cleanup();
          resolve(response.access_token);
        },
        error_callback: ({ type }) => {
          if (type === "popup_closed") return fail("The Google account window was closed.");
          if (type === "popup_failed_to_open") return fail("Allow pop-ups for QPrint and try again.");
          fail("Could not connect to Google Drive. Try again.");
        },
      }).requestAccessToken({ prompt: "select_account" });
    } catch {
      fail("Could not start Google authorization. Try again.");
    }
  });
}

async function driveFetch(url: string, signal: AbortSignal, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal, credentials: "omit", redirect: "error" });
  } catch {
    signal.throwIfAborted();
    throw new Error("Could not reach Google Drive. Check your connection and try again.");
  }
}

async function driveError(response: Response): Promise<Error> {
  if (response.status === 401) return new DriveAccessExpired("Google Drive access expired. Sign in again.");
  if (response.status === 429 || response.status >= 500) return new Error("Google Drive is busy. Try again in a moment.");
  if (response.status === 403) {
    const result = await response.json().catch(() => null);
    const errors = result?.error?.errors;
    if (Array.isArray(errors) && errors.some((item) => item?.reason === "storageQuotaExceeded")) {
      return new Error("Your Google Drive is out of storage. Free up space and try again.");
    }
    return new Error("Google Drive did not allow this request. Check the account’s access, then try again.");
  }
  if (response.status === 404) return new Error("This saved file is no longer available in Google Drive.");
  return new Error("Google Drive could not finish the request. Try again.");
}

async function driveJson(response: Response) {
  if (!response.ok) throw await driveError(response);
  return response.json().catch(() => null);
}

async function confirmExistingCopy(id: string, authorization: { Authorization: string }, signal: AbortSignal) {
  // Google may have completed an upload whose response never reached the browser.
  const existing = await driveJson(await driveFetch(`${driveOrigin}/drive/v3/files/${encodeURIComponent(id)}?fields=id,trashed`, signal, { headers: authorization }));
  if (existing?.id !== id || existing.trashed !== false) {
    throw new Error("Could not confirm the earlier copy in Google Drive.");
  }
}

function getUploadSession(location: string | null) {
  let session: URL | undefined;
  try {
    if (location) session = new URL(location, driveOrigin);
  } catch {
    // Reject invalid session URLs below along with unexpected origins and paths.
  }
  if (session?.origin !== driveOrigin || session.pathname !== uploadPath || !session.searchParams.get("upload_id")) {
    throw new Error("Google Drive did not provide a valid upload session. Try again.");
  }
  return session.href;
}

async function uploadOriginal(file: File, id: string, authorization: { Authorization: string }, signal: AbortSignal, parent?: string) {
  const contentType = file.type || "application/octet-stream";
  const response = await driveFetch(`${driveOrigin}${uploadPath}?uploadType=resumable&fields=id`, signal, {
    method: "POST",
    headers: {
      ...authorization,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": contentType,
      "X-Upload-Content-Length": String(file.size),
    },
    body: JSON.stringify({ id, name: file.name, ...(parent ? { parents: [parent] } : {}) }),
  });

  if (response.status === 409) return confirmExistingCopy(id, authorization, signal);
  if (!response.ok) throw await driveError(response);

  const upload = await driveFetch(getUploadSession(response.headers.get("Location")), signal, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: file,
  });
  if (upload.status === 409) return confirmExistingCopy(id, authorization, signal);
  const saved = await driveJson(upload);
  if (saved?.id !== id) throw new Error("Google Drive did not confirm the saved copy. Try again.");
}

function driveAuthorization(token: string) {
  return { Authorization: `Bearer ${token}` };
}

export async function readDriveAccount(token: string, signal: AbortSignal): Promise<DriveAccount> {
  const about = await driveJson(await driveFetch(`${driveOrigin}/drive/v3/about?fields=user(permissionId,emailAddress)`, signal,
    { headers: driveAuthorization(token) }));
  const { permissionId, emailAddress } = about?.user ?? {};
  if (typeof permissionId !== "string" || !permissionId) throw new Error("Could not identify the selected Google Drive account.");
  return { id: permissionId, email: typeof emailAddress === "string" ? emailAddress : "", token };
}

async function prepareDriveBatch(count: number, account: DriveAccount, batch: DriveSaveBatch, signal: AbortSignal, parent?: string) {
  if (batch.accountId && batch.accountId !== account.id) {
    throw new Error("Choose the same Google account you used to start saving these files.");
  }
  batch.accountId = account.id;
  if (!batch.fileIds) {
    const query = new URLSearchParams({ count: String(count), ...(parent ? { space: parent } : {}) });
    const result = await driveJson(await driveFetch(`${filesPath}/generateIds?${query}`, signal, { headers: driveAuthorization(account.token) }));
    const ids: unknown = result?.ids;
    if (!Array.isArray(ids) || ids.length !== count || !ids.every(isDriveId)) {
      throw new Error("Google Drive could not prepare the files. Try again.");
    }
    batch.fileIds = ids;
  }
  return batch.fileIds;
}

async function saveDriveBatch(files: readonly File[], account: DriveAccount, batch: DriveSaveBatch, signal: AbortSignal,
  parent?: string, onProgress?: (savedCount: number) => void) {
  const authorization = driveAuthorization(account.token);
  const ids = await prepareDriveBatch(files.length, account, batch, signal, parent);
  for (let index = batch.savedCount; index < files.length; index++) {
    signal.throwIfAborted();
    await uploadOriginal(files[index], ids[index], authorization, signal, parent);
    batch.savedCount = index + 1;
    onProgress?.(batch.savedCount);
  }
}

export async function saveOriginalsToDrive(
  files: readonly File[],
  token: string,
  batch: DriveSaveBatch,
  signal: AbortSignal,
  onProgress: (savedCount: number) => void,
) {
  await saveDriveBatch(files, await readDriveAccount(token, signal), batch, signal, undefined, onProgress);
}

export async function backupOrderToDrive(input: DriveBackupInput, account: DriveAccount, batch: DriveSaveBatch, signal: AbortSignal) {
  const { files, ...details } = input;
  const ids = await prepareDriveBatch(files.length + 1, account, batch, signal, privateFolder);
  const manifest: DriveOrderBackup = { ...details, version: 1, files: files.map(({ source, settings }, index) => ({
    id: ids[index], name: source.name, size: source.size, mimeType: source.type, settings,
  })) };
  const index = new File([JSON.stringify(manifest)], `${manifestPrefix}${details.jobCode}.json`, { type: "application/json" });
  // Publish the manifest last so history never lists a partially uploaded order.
  await saveDriveBatch([...files.map(({ source }) => source), index], account, batch, signal, privateFolder);
  return { id: ids[files.length], jobCode: details.jobCode, createdAt: new Date().toISOString() };
}

const jobCodePattern = /^QP-[A-F0-9]{10}$/i;
const manifestNamePattern = /^qprint-order-(QP-[A-F0-9]{10})\.json$/i;
const maxBackupFileSize = 20 * 1024 * 1024;
const maxBackupTotalSize = 50 * 1024 * 1024;

function isDriveId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value);
}

export async function listDriveOrders(account: DriveAccount, signal: AbortSignal, pageToken?: string): Promise<{ orders: DriveOrderEntry[]; nextPageToken?: string }> {
  const query = new URLSearchParams({ spaces: privateFolder, q: `name contains '${manifestPrefix}'`,
    fields: "nextPageToken,files(id,name,createdTime)", orderBy: "createdTime desc", pageSize: "20",
    ...(pageToken ? { pageToken } : {}) });
  const result = await driveJson(await driveFetch(`${filesPath}?${query}`, signal, { headers: driveAuthorization(account.token) }));
  if (!result || (result.files !== undefined && !Array.isArray(result.files))) throw new Error("Could not read saved orders from Google Drive.");
  const orders: DriveOrderEntry[] = [];
  for (const file of result.files ?? []) {
    const match = typeof file?.name === "string" && manifestNamePattern.exec(file.name);
    if (match && isDriveId(file.id) && typeof file.createdTime === "string" && Number.isFinite(Date.parse(file.createdTime))) {
      orders.push({ id: file.id, jobCode: match[1], createdAt: file.createdTime });
    }
  }
  return { orders, nextPageToken: typeof result.nextPageToken === "string" ? result.nextPageToken : undefined };
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

const copiesValid = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 999;
const colorValid = (value: unknown) => value === "black_white" || value === "colored";
const modeValid = (value: unknown) => value === "automatic" || colorValid(value);
const orientationValid = (value: unknown) => value === "portrait" || value === "landscape";
const paperValid = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9 ]{1,20}$/.test(value);

function fileSettingsValid(value: unknown) {
  if (!record(value) || typeof value.pageCount !== "number" || !Number.isSafeInteger(value.pageCount) || value.pageCount < 1
    || !Array.isArray(value.pageRanges) || !value.pageRanges.length || !record(value.colors) || !record(value.choices)) return false;
  const { pageCount, pageRanges, colors, choices } = value;
  const { paper, layout, copies, mode } = choices;
  if ((paper !== undefined && paper !== "" && !paperValid(paper)) || (layout !== undefined && layout !== "" && !orientationValid(layout))
    || (copies !== undefined && !copiesValid(copies)) || (mode !== undefined && !modeValid(mode))) return false;
  let end = 0;
  for (const range of pageRanges) {
    if (!record(range) || typeof range.start !== "number" || typeof range.end !== "number"
      || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start <= end || range.end < range.start || range.end > pageCount) return false;
    end = range.end;
  }
  return Object.entries(colors).every(([page, color]) => /^\d+$/.test(page) && Number(page) >= 1 && Number(page) <= pageCount && colorValid(color));
}

function isDriveBackup(value: unknown, entry: DriveOrderEntry): value is DriveOrderBackup {
  if (!record(value) || value.version !== 1 || value.jobCode !== entry.jobCode || !jobCodePattern.test(entry.jobCode)
    || typeof value.qrToken !== "string" || !/^[\w-]{43}$/.test(value.qrToken)
    || typeof value.expiresAt !== "string" || !Number.isFinite(Date.parse(value.expiresAt)) || !record(value.settings)
    || !Array.isArray(value.files) || !value.files.length || value.files.length > 20) return false;
  const { paper, orientation, copies, mode } = value.settings;
  if ((paper !== null && !paperValid(paper)) || (orientation !== null && !orientationValid(orientation)) || !copiesValid(copies) || !modeValid(mode)) return false;
  const ids = new Set<string>();
  let total = 0;
  for (const file of value.files) {
    if (!record(file) || !isDriveId(file.id) || ids.has(file.id) || typeof file.name !== "string" || file.name.length > 512
      || !/\.(pdf|docx|jpe?g|png)$/i.test(file.name) || typeof file.mimeType !== "string"
      || typeof file.size !== "number" || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > maxBackupFileSize
      || !fileSettingsValid(file.settings)) return false;
    ids.add(file.id);
    total += file.size;
  }
  return total <= maxBackupTotalSize;
}

async function driveMedia(account: DriveAccount, id: string, signal: AbortSignal) {
  if (!isDriveId(id)) throw new Error("Invalid saved Google Drive file.");
  const response = await driveFetch(`${filesPath}/${encodeURIComponent(id)}?alt=media`, signal, { headers: driveAuthorization(account.token) });
  if (!response.ok) throw await driveError(response);
  return response;
}

export async function readDriveOrder(account: DriveAccount, entry: DriveOrderEntry, signal: AbortSignal) {
  const response = await driveMedia(account, entry.id, signal);
  const manifest: unknown = await response.json().catch(() => null);
  if (!isDriveBackup(manifest, entry)) throw new Error("Could not read this saved order. The backup data is invalid or from an unsupported version.");
  return manifest;
}

export async function restoreDriveOrder(account: DriveAccount, order: DriveOrderBackup, signal: AbortSignal): Promise<RestoredDriveOrder> {
  const files: RestoredDriveOrder["files"] = [];
  for (const { id, name, size, mimeType, settings } of order.files) {
    signal.throwIfAborted();
    const response = await driveMedia(account, id, signal);
    const data = await response.blob();
    if (data.size !== size) throw new Error("A saved file is incomplete. Try restoring the order again.");
    files.push({ source: new File([data], name, { type: mimeType }), settings });
  }
  return { settings: order.settings, files };
}
