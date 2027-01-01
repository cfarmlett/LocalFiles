const marker = "startxref";

/**
 * How often the file was saved by adding to it, which keeps what it contained before.
 *
 * Each time adds a list of objects, and the place of that list at its end. Two kinds of
 * files have another one without an earlier version: those prepared for the web, where
 * it gives the place 0, and those of Word, where it is an empty list.
 */
export function countEarlierVersions(bytes: Uint8Array): number | undefined {
  const headerStart = Math.max(0, findText(bytes, "%PDF-", 0, 1024));
  const places = new Set<number>();
  let position = findText(bytes, marker, 0);

  while (position >= 0) {
    const text = readText(bytes, position + marker.length, 40);
    const place = Number(/^\s+(\d+)/.exec(text)?.[1] ?? 0) + headerStart;

    if (place > headerStart && isObjectList(readText(bytes, place, 80))) {
      places.add(place);
    }

    position = findText(bytes, marker, position + marker.length);
  }

  return places.size === 0 ? undefined : places.size - 1;
}

export function readHeaderVersion(bytes: Uint8Array): string | undefined {
  return /%PDF-(\d\.\d)/.exec(readText(bytes, 0, 1024))?.[1];
}

/** Other data can contain the marker by chance, or a PDF inside this one. */
function isObjectList(text: string): boolean {
  const start = text.trimStart();

  return (
    /^\d+\s+\d+\s+obj\b/.test(start) ||
    (/^xref\b/.test(start) && !/^xref\s+0\s+0\s+trailer/.test(start))
  );
}

function readText(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function findText(
  bytes: Uint8Array,
  text: string,
  start: number,
  end = bytes.length,
): number {
  const codes = Array.from(text, (character) => character.charCodeAt(0));
  let position = bytes.indexOf(codes[0], start);

  while (position >= 0 && position + codes.length <= end) {
    if (codes.every((code, index) => bytes[position + index] === code)) {
      return position;
    }

    position = bytes.indexOf(codes[0], position + 1);
  }

  return -1;
}
