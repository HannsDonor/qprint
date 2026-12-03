import "server-only";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { PrintRange } from "@/lib/print-colors";

export async function reusableDocuments(connection: Pick<Pool, "query">, jobId: number, lock = false) {
  const [rows] = await connection.query<(RowDataPacket & {
    id: number; source_document_id: number | null; original_filename: string; stored_filename: string; file_path: string;
    file_size: number; mime_type: string; page_count: number; page_ranges: PrintRange[] | string | null;
    expires_at: Date | null; deleted_at: Date | null;
  })[]>(`SELECT id, source_document_id, original_filename, stored_filename, file_path, file_size, mime_type,
    page_count, page_ranges, expires_at, deleted_at FROM documents WHERE job_id = ? ORDER BY id${lock ? " FOR UPDATE" : ""}`, [jobId]);
  const now = new Date();
  if (!rows.length || rows.some((file) => file.deleted_at || !file.expires_at || file.expires_at <= now
    || !/\.pdf$/i.test(file.original_filename) || !file.page_ranges)) return null;

  const storageRoot = path.resolve(process.cwd(), "storage", "documents") + path.sep;
  const available = await Promise.all(rows.map(async (file) => {
    const location = path.resolve(process.cwd(), file.file_path);
    if (!location.startsWith(storageRoot)) return false;
    return stat(location).then((info) => info.isFile() && info.size > 0, () => false);
  }));
  const expiresAt = new Date(Math.min(...rows.map((file) => file.expires_at!.getTime())));
  return available.every(Boolean) && expiresAt.getTime() > Date.now() ? { files: rows, expiresAt } : null;
}
