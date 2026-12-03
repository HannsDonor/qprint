import { rm } from "node:fs/promises";
import path from "node:path";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { db } from "@/lib/db";
import { collectedFilesDeadline, paidFilesDeadline } from "@/lib/order-retention";

export class DocumentsUnavailableError extends Error {}

// Call inside the payment transaction after locking the order.
export async function retainDocumentsForPrinting(connection: PoolConnection, jobId: number) {
  const [documents] = await connection.query<(RowDataPacket & { deleted_at: Date | null; expires_at: Date | null; source_document_id?: number | null })[]>(
    `SELECT * FROM documents WHERE job_id = ? FOR UPDATE`, [jobId],
  );
  const paidAt = new Date();
  if (!documents.length || documents.some((document) =>
    document.deleted_at || (document.expires_at && document.expires_at <= paidAt) || (document.source_document_id && !document.expires_at))) {
    throw new DocumentsUnavailableError("This print order's files have expired or are unavailable. Ask the customer to upload them again.");
  }
  const deadline = documents.reduce((limit, document) =>
    document.source_document_id && document.expires_at && document.expires_at < limit ? document.expires_at : limit,
  paidFilesDeadline(paidAt));
  await connection.execute(`UPDATE documents SET expires_at = ? WHERE job_id = ?`, [deadline, jobId]);
  return paidAt;
}

// Call inside the pickup transaction after locking the order.
export async function scheduleCollectedDocumentCleanup(connection: PoolConnection, jobId: number, paidAt: Date, collectedAt: Date) {
  const deadline = collectedFilesDeadline(paidAt, collectedAt);
  await connection.execute(`UPDATE documents SET expires_at = COALESCE(LEAST(expires_at, ?), ?)
    WHERE job_id = ? AND deleted_at IS NULL`, [deadline, deadline, jobId]);
}

export async function cleanupExpiredDocuments() {
  const cutoff = new Date();
  const [candidates] = await db.query<(RowDataPacket & { id: number })[]>(`SELECT id
    FROM documents WHERE expires_at <= ? AND deleted_at IS NULL ORDER BY expires_at LIMIT 100`, [cutoff]);
  if (!candidates.length) return;

  const storageRoot = path.resolve(process.cwd(), "storage", "documents") + path.sep;
  const connection = await db.getConnection();
  try {
    for (const candidate of candidates) {
      await connection.beginTransaction();
      try {
        // Payment may have extended this deadline since the candidate was selected.
        const [documents] = await connection.query<(RowDataPacket & { file_path: string; source_document_id?: number | null })[]>(`SELECT *
          FROM documents WHERE id = ? AND expires_at <= ? AND deleted_at IS NULL FOR UPDATE`, [candidate.id, cutoff]);
        const document = documents[0];
        if (document) {
          const resolvedPath = path.resolve(process.cwd(), document.file_path);
          if (!resolvedPath.startsWith(storageRoot)) throw new Error("Document path is outside the storage directory.");
          if (!document.source_document_id) await rm(resolvedPath, { force: true });
          await connection.execute(`UPDATE documents SET deleted_at = ? WHERE id = ?`, [new Date(), candidate.id]);
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        console.error("Could not remove expired document", candidate.id, error);
      }
    }
  } finally {
    connection.release();
  }
}
