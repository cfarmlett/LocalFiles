export function createPdfObjectUrl(content: Uint8Array | Blob): string {
  return URL.createObjectURL(
    content instanceof Blob
      ? content
      : new Blob([new Uint8Array(content)], { type: "application/pdf" }),
  );
}
