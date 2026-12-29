import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { App, appSections, toolSections } from "./App";

describe("App shell", () => {
  it("defines the expected sections", () => {
    expect(appSections.map((section) => section.label)).toEqual([
      "Home",
      "Organize Pages",
      "Split PDF",
      "Merge PDF",
      "Reorder Pages",
      "Rotate Pages",
      "Delete Pages",
      "Remove Metadata",
      "Redact PDF",
      "Privacy",
    ]);

    expect(toolSections.map((section) => section.label)).toEqual([
      "Organize Pages",
      "Split PDF",
      "Merge PDF",
      "Reorder Pages",
      "Rotate Pages",
      "Delete Pages",
      "Remove Metadata",
    ]);
  });

  it("renders verifiable local-processing claims and honest limitations", () => {
    const markup = renderToStaticMarkup(<App />);

    expect(markup).toContain("LocalFiles.org");
    expect(markup).toContain('aria-label="PDF tools"');
    expect(
      [...markup.matchAll(/class="privacy-note">([^<]*)</g)].map(
        ([, statement]) => statement,
      ),
    ).toEqual([
      "Files are processed locally in your browser.",
      "The app has no accounts, tracking, analytics, or telemetry.",
      "Files are not uploaded to a LocalFiles server.",
    ]);
    expect(markup).toContain(
      "Cloudflare hosts this site. It receives connection information, such as your IP address and connection errors, but not your files.",
    );
    expect(markup).toContain('class="current-section visually-hidden"');
    expect(markup).toContain("Choose one PDF or drop it here");
    expect(markup).toContain("Reorder Pages");
    expect(markup).toContain("Rotate Pages");
    expect(markup).toContain("Delete Pages");
    expect(markup).toContain("Remove Metadata");
    expect(markup).toContain("Redaction is not available.");
    expect(markup).toContain('status-label">Unavailable');
    expect(markup).toContain('aria-label="Trust and project resources"');
    expect(markup).toContain('href="https://github.com/cfarmlett/LocalFiles"');
    expect(markup).toContain(
      'href="https://github.com/cfarmlett/LocalFiles/blob/main/LICENSE"',
    );
    expect(markup).toContain(
      'href="https://github.com/cfarmlett/LocalFiles/blob/main/PRIVACY.md"',
    );
    expect(markup).toContain(
      'href="https://github.com/cfarmlett/LocalFiles/blob/main/SECURITY.md"',
    );
  });
});
