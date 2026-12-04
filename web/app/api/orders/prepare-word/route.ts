import { DOMParser } from "@xmldom/xmldom";
import JSZip from "jszip";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { bytesPerMB, maxPdfFileMB } from "@/lib/print-pdf";
import { isSameOrigin } from "@/lib/same-origin";

const run = promisify(execFile);
const maxFileBytes = maxPdfFileMB * bytesPerMB;
const maxExpandedBytes = 64 * bytesPerMB;
const wordContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const invalidDocument = "This Word file could not be opened. Upload an unprotected .docx or export it to PDF.";
const officeProfile = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  </item>
</oor:items>`;
let converting = false;

class WordUploadError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
  }
}

async function readWordUpload(request: Request) {
  if (Number(request.headers.get("content-length")) > maxFileBytes) {
    throw new WordUploadError(`Word files must be ${maxPdfFileMB} MB or smaller.`, 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new WordUploadError(invalidDocument);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxFileBytes) {
        await reader.cancel().catch(() => undefined);
        throw new WordUploadError(`Word files must be ${maxPdfFileMB} MB or smaller.`, 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, length);
}

function wordXml(bytes: Buffer) {
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le"
    : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
  const xml = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY|\0/i.test(xml)) throw new WordUploadError(invalidDocument);
  return xml;
}

const xmlParser = new DOMParser({
  errorHandler: () => { throw new WordUploadError(invalidDocument); },
});

async function validateWordArchive(input: Buffer) {
  const archive = await JSZip.loadAsync(input);
  const entries = Object.values(archive.files);
  if (entries.length > 1500 || !archive.file("word/document.xml")) throw new WordUploadError(invalidDocument);
  // Hand the converter the same bounded ZIP entries that were inspected here.
  const checked = new JSZip();
  let expanded = 0;
  let foundWordType = false;
  for (const entry of entries) {
    if (entry.dir) continue;
    if ((entry.unsafeOriginalName && entry.unsafeOriginalName !== entry.name) || /[\\:\0]/.test(entry.name)) {
      throw new WordUploadError(invalidDocument);
    }
    if (/^word\/(?:activeX|embeddings)\/|vbaProject\./i.test(entry.name)) {
      throw new WordUploadError("Export Word files with macros or embedded objects to PDF first.");
    }
    const chunks: Buffer[] = [];
    for await (const chunk of new Readable().wrap(entry.nodeStream())) {
      const bytes = Buffer.from(chunk);
      expanded += bytes.length;
      if (expanded > maxExpandedBytes) throw new WordUploadError("This Word file expands to too much data. Export a smaller PDF and try again.");
      chunks.push(bytes);
    }
    const content = Buffer.concat(chunks);
    if (/\.(?:xml|rels)$/i.test(entry.name)) {
      const xml = wordXml(content);
      if (entry.name === "[Content_Types].xml") {
        const types = xmlParser.parseFromString(xml, "application/xml");
        foundWordType = Array.from(types.getElementsByTagNameNS("*", "Override")).some((item) =>
          item.getAttribute("PartName") === "/word/document.xml" && item.getAttribute("ContentType") === wordContentType);
      }
      if (/\.rels$/i.test(entry.name)) {
        const relations = xmlParser.parseFromString(xml, "application/xml");
        for (const link of Array.from(relations.getElementsByTagNameNS("*", "Relationship"))) {
          const target = link.getAttribute("Target") ?? "";
          const external = link.getAttribute("TargetMode")?.toLowerCase() === "external" || /^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(target.trim());
          const webLink = link.getAttribute("Type")?.endsWith("/hyperlink") && /^(?:https?:\/\/|mailto:)/i.test(target);
          if (external && !webLink) throw new WordUploadError("This Word file uses externally linked content. Export it to PDF first.");
        }
      }
    }
    checked.file(entry.name, content);
  }
  if (!foundWordType) throw new WordUploadError(invalidDocument);
  return checked.generateAsync({ type: "nodebuffer", compression: "STORE" });
}

async function convertWord(input: Buffer) {
  const checked = await validateWordArchive(input);
  const directory = await mkdtemp(path.join(tmpdir(), "qprint-word-"));
  try {
    const profile = path.join(directory, "profile");
    const profileUser = path.join(profile, "user");
    const document = path.join(directory, "upload.docx");
    const pdf = path.join(directory, "upload.pdf");
    await mkdir(profileUser, { recursive: true });
    await Promise.all([
      writeFile(document, checked, { mode: 0o600 }),
      writeFile(path.join(profileUser, "registrymodifications.xcu"), officeProfile),
    ]);
    const office = process.env.QPRINT_LIBREOFFICE_PATH || (process.platform === "win32"
      ? path.join(process.env.ProgramFiles || "C:/Program Files", "LibreOffice", "program", "soffice.com")
      : "soffice");
    await run(office, [
      `-env:UserInstallation=${pathToFileURL(profile).href}`, "--headless", "--norestore",
      "--convert-to", "pdf:writer_pdf_Export", "--outdir", directory, document,
    ], { cwd: directory, timeout: 30_000, windowsHide: true, maxBuffer: 64 * 1024 });
    if ((await stat(pdf)).size > maxFileBytes) throw new WordUploadError("The prepared PDF is too large. Use a smaller Word file or split it.");
    return await readFile(pdf);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch((error: unknown) => {
      console.error("Could not clean up a QPrint Word conversion", error);
    });
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Upload the Word file from QPrint." }, { status: 403 });
  if (converting) return Response.json({ error: "Another Word file is being prepared. Try again in a moment." }, { status: 429 });
  converting = true;
  try {
    const pdf = await convertWord(await readWordUpload(request));
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof WordUploadError) return Response.json({ error: error.message }, { status: error.status });
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && (error as NodeJS.ErrnoException).syscall?.startsWith("spawn")) {
      return Response.json({ error: "Word conversion is unavailable on this server. Upload a PDF instead." }, { status: 503 });
    }
    return Response.json({ error: invalidDocument }, { status: 422 });
  } finally {
    converting = false;
  }
}
