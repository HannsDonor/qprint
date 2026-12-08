import "server-only";
import { del, get, head, put } from "@vercel/blob";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

// Locally uploaded customer files are runtime data and must stay out of the deployment bundle.
const localDirectory = path.resolve(/* turbopackIgnore: true */ process.cwd(), "storage", "documents");
const blobPrefix = "blob:";
const storedFilename = /^[a-f0-9]{48}\.pdf$/;

function documentLocation(reference: string): { pathname: string } | { filename: string } | null {
  if (reference.startsWith(blobPrefix)) {
    const pathname = reference.slice(blobPrefix.length);
    const filename = pathname.slice("documents/".length);
    if (pathname.startsWith("documents/") && storedFilename.test(filename)) return { pathname };
    return null;
  }

  const filename = path.resolve(/* turbopackIgnore: true */ process.cwd(), reference);
  return filename.startsWith(localDirectory + path.sep) ? { filename } : null;
}

export async function saveOrderDocument(filename: string, bytes: Buffer) {
  if (!storedFilename.test(filename)) throw new Error("Invalid stored document filename.");
  if (process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN) {
    const blob = await put(`documents/${filename}`, bytes, { access: "private", contentType: "application/pdf" });
    return blobPrefix + blob.pathname;
  }
  if (process.env.VERCEL === "1") throw new Error("Connect a private Vercel Blob store to save print documents.");

  await mkdir(/* turbopackIgnore: true */ localDirectory, { recursive: true, mode: 0o700 });
  const destination = path.join(localDirectory, filename);
  await writeFile(/* turbopackIgnore: true */ destination, bytes, { flag: "wx", mode: 0o600 });
  return path.relative(process.cwd(), destination).split(path.sep).join("/");
}

export async function orderDocumentExists(reference: string) {
  const location = documentLocation(reference);
  if (!location) return false;
  if ("pathname" in location) return head(location.pathname).then((info) => info.size > 0, () => false);
  return stat(/* turbopackIgnore: true */ location.filename).then((info) => info.isFile() && info.size > 0, () => false);
}

export async function readOrderDocument(reference: string) {
  const location = documentLocation(reference);
  if (!location) return null;
  if ("pathname" in location) {
    const result = await get(location.pathname, { access: "private", useCache: false });
    return result?.statusCode === 200 ? new Response(result.stream).arrayBuffer() : null;
  }
  try {
    return new Uint8Array(await readFile(/* turbopackIgnore: true */ location.filename));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function deleteOrderDocument(reference: string) {
  const location = documentLocation(reference);
  if (!location) throw new Error("Document path is outside the storage directory.");
  if ("pathname" in location) await del(location.pathname);
  else await rm(/* turbopackIgnore: true */ location.filename, { force: true });
}
