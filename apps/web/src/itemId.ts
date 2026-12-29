let nextItemId = 0;

/**
 * Creates an id for items held in memory by the current page.
 *
 * `crypto.randomUUID` only exists in secure contexts, so it is missing when the
 * app is opened from another device at a plain `http://` local-network address.
 * These ids only need to be unique within the page.
 */
export function createItemId(): string {
  nextItemId += 1;

  return `item-${nextItemId}`;
}
