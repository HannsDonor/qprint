const identityScript = "https://accounts.google.com/gsi/client";
const driveScope = "https://www.googleapis.com/auth/drive.file";
const driveOrigin = "https://www.googleapis.com";
const uploadPath = "/upload/drive/v3/files";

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
export function requestGoogleDriveToken(clientId: string, signal: AbortSignal): Promise<string> {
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
        scope: driveScope,
        include_granted_scopes: false,
        callback: (response) => {
          if (response.error === "access_denied") return fail("Google Drive access was declined.");
          if (response.error || !response.access_token) return fail("Could not connect to Google Drive. Try again.");
          if (!response.scope?.split(/\s+/).includes(driveScope)) {
            return fail("Allow QPrint to create the copies in Google Drive, then try again.");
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
  if (response.status === 401) return new Error("Google Drive access expired. Choose your account again.");
  if (response.status === 429 || response.status >= 500) return new Error("Google Drive is busy. Try again in a moment.");
  if (response.status === 403) {
    const result = await response.json().catch(() => null);
    const errors = result?.error?.errors;
    if (Array.isArray(errors) && errors.some((item) => item?.reason === "storageQuotaExceeded")) {
      return new Error("Your Google Drive is out of storage. Free up space and try again.");
    }
    return new Error("Google Drive did not allow this save. Check the account’s access, then try again.");
  }
  return new Error("Google Drive could not save the file. Try again.");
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

async function uploadOriginal(file: File, id: string, authorization: { Authorization: string }, signal: AbortSignal) {
  const contentType = file.type || "application/octet-stream";
  const response = await driveFetch(`${driveOrigin}${uploadPath}?uploadType=resumable&fields=id`, signal, {
    method: "POST",
    headers: {
      ...authorization,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": contentType,
      "X-Upload-Content-Length": String(file.size),
    },
    body: JSON.stringify({ id, name: file.name }),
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

export async function saveOriginalsToDrive(
  files: readonly File[],
  token: string,
  batch: DriveSaveBatch,
  signal: AbortSignal,
  onProgress: (savedCount: number) => void,
) {
  const authorization = { Authorization: `Bearer ${token}` };
  const about = await driveJson(await driveFetch(`${driveOrigin}/drive/v3/about?fields=user(permissionId)`, signal, { headers: authorization }));
  const accountId = about?.user?.permissionId;
  if (typeof accountId !== "string" || !accountId) throw new Error("Could not identify the selected Google Drive account.");
  if (batch.accountId && batch.accountId !== accountId) {
    throw new Error("Choose the same Google account you used to start saving these files.");
  }

  if (!batch.fileIds) {
    const result = await driveJson(await driveFetch(`${driveOrigin}/drive/v3/files/generateIds?count=${files.length}`, signal, { headers: authorization }));
    const ids: unknown = result?.ids;
    if (!Array.isArray(ids) || ids.length !== files.length || ids.some((id) => typeof id !== "string" || !id)) {
      throw new Error("Google Drive could not prepare the files. Try again.");
    }
    batch.accountId = accountId;
    batch.fileIds = ids;
  }

  for (let index = batch.savedCount; index < files.length; index++) {
    signal.throwIfAborted();
    await uploadOriginal(files[index], batch.fileIds[index], authorization, signal);
    batch.savedCount = index + 1;
    onProgress(batch.savedCount);
  }
}
