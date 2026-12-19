/**
 * Strict metadata validation for document uploads. This module is intentionally
 * framework-independent so it can be tested without loading server-only code.
 */
export function validateDocumentMetadata(input: {
  originalName: string;
  mediaType: string;
  sizeBytes: number;
}) {
  const originalName = input.originalName.trim();
  const mediaType = input.mediaType.trim().toLowerCase();
  const sizeBytes = input.sizeBytes;
  const allowedTypes = new Set([
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/plain",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ]);
  if (!originalName || originalName.length > 255 || /[\\/\\0-\\x1f]/.test(originalName)) {
    throw new Error("The document filename is invalid.");
  }
  if (!allowedTypes.has(mediaType)) throw new Error("This document type is not allowed.");
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 25 * 1024 * 1024) {
    throw new Error("Documents must be between 1 byte and 25 MB.");
  }
  return { originalName, mediaType, sizeBytes };
}
