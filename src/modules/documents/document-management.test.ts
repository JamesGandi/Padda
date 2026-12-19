import { describe, expect, it } from "vitest";
import { validateDocumentMetadata } from "./document-management";

describe("document metadata validation", () => {
  it("normalizes allowed metadata", () => {
    expect(validateDocumentMetadata({
      originalName: "  contract.pdf ",
      mediaType: "APPLICATION/PDF",
      sizeBytes: 1024,
    })).toEqual({
      originalName: "contract.pdf",
      mediaType: "application/pdf",
      sizeBytes: 1024,
    });
  });

  it("rejects path-like filenames and unsupported content types", () => {
    expect(() => validateDocumentMetadata({
      originalName: "../private.pdf",
      mediaType: "application/pdf",
      sizeBytes: 100,
    })).toThrow("filename is invalid");
    expect(() => validateDocumentMetadata({
      originalName: "payload.exe",
      mediaType: "application/octet-stream",
      sizeBytes: 100,
    })).toThrow("type is not allowed");
  });

  it("rejects empty, oversized and invalid byte lengths", () => {
    for (const sizeBytes of [0, -1, 25 * 1024 * 1024 + 1, 1.5, Number.NaN]) {
      expect(() => validateDocumentMetadata({
        originalName: "file.pdf",
        mediaType: "application/pdf",
        sizeBytes,
      })).toThrow("between 1 byte and 25 MB");
    }
  });
});
