import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MetadataRemovalPage } from "./MetadataRemovalPage";

describe("MetadataRemovalPage", () => {
  it("renders the default metadata removal workflow controls", () => {
    const markup = renderToStaticMarkup(<MetadataRemovalPage />);

    expect(markup).toContain("Choose one PDF or drop it here");
    expect(markup).toContain("No PDF selected yet.");
    expect(markup).toContain("Remove Metadata");
    expect(markup.replace(/\s+/g, " ")).toContain(
      "Remove Metadata clears eight standard document properties. Their values may still exist in bookmarks, other properties, XMP metadata, or earlier saved versions of the PDF. Sensitive information may remain recoverable.",
    );
    expect(markup).not.toContain("Redact");
    expect(markup).not.toContain("Edit Metadata");
  });
});
