import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { PlaceholderPanel, PrivacyNote, Section } from "@localfiles/ui";

import type {
  CarriedFiles,
  FilesPickedHandler,
  ToolFile,
} from "./carriedFiles";
import { CarriedFilesBar } from "./CarriedFilesBar";
import { DeletePagesPage } from "./DeletePagesPage";
import { FileDiscovery } from "./FileDiscovery";
import { FileIntake, FileProblems } from "./FileIntake";
import { getFilesForTool } from "./fileWorkspace";
import { MergePdfPage } from "./MergePdfPage";
import { MetadataRemovalPage } from "./MetadataRemovalPage";
import { ReorderPagesPage } from "./ReorderPagesPage";
import { RotatePagesPage } from "./RotatePagesPage";
import { SplitPdfPage } from "./SplitPdfPage";
import "./styles.css";
import { ToolMenu } from "./ToolMenu";
import { tools, type ToolId } from "./toolCatalog";
import { useFileDrop } from "./useFileDrop";
import {
  useFileWorkspace,
  type FileWorkspaceController,
} from "./useFileWorkspace";

type SectionId = "home" | ToolId | "redact" | "privacy";

type AppSection = Readonly<{
  id: SectionId;
  label: string;
}>;

export const toolSections: readonly AppSection[] = tools;

export const appSections: readonly AppSection[] = [
  { id: "home", label: "Home" },
  ...toolSections,
  { id: "redact", label: "Redact PDF" },
  { id: "privacy", label: "Privacy" },
];

type PickedFiles =
  | Readonly<{
      toolId: ToolId;
      files: readonly ToolFile[];
    }>
  | undefined;

function getSectionIdFromHash(): SectionId {
  return getHashDestination() ?? "home";
}

function getHashDestination(): SectionId | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  const hashSectionId = window.location.hash.slice(1);

  return appSections.some((section) => section.id === hashSectionId)
    ? (hashSectionId as SectionId)
    : undefined;
}

export function App() {
  const [activeSection, setActiveSection] =
    useState<SectionId>(getSectionIdFromHash);
  const sectionTitle = useMemo(
    () => appSections.find((section) => section.id === activeSection)?.label,
    [activeSection],
  );

  const workspace = useFileWorkspace();
  const hasFiles = workspace.readyFiles.length > 0;
  const openTool = tools.find((tool) => tool.id === activeSection);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hadFiles = useRef(false);
  const pickedFiles = useRef<PickedFiles>(undefined);
  const [hashChangeCount, setHashChangeCount] = useState(0);
  const { dropTargetProps, isDraggingFiles } = useFileDrop((files) => {
    void workspace.addFiles(files);
  });

  const onHashChange = useEffectEvent(() => {
    const nextSection = getSectionIdFromHash();

    setActiveSection(nextSection);
    setHashChangeCount((count) => count + 1);
    workspace.dismissProblems();
    sharePickedFiles(nextSection);
  });

  useEffect(() => {
    const listener = () => onHashChange();

    window.addEventListener("hashchange", listener);

    return () => {
      window.removeEventListener("hashchange", listener);
    };
  }, []);

  // The page shows one view at a time, so moving between views is announced and
  // positioned here, not by the browser's anchors. The hash change count reruns
  // this after the browser's own jump to the anchor.
  useLayoutEffect(() => {
    const isSwitchingLayout = hadFiles.current !== hasFiles;

    hadFiles.current = hasFiles;

    if (activeSection !== "home" && openTool === undefined) {
      document.getElementById(activeSection)?.scrollIntoView();
      return;
    }

    window.scrollTo(0, 0);

    // Loading the page directly leaves focus where the browser puts it.
    if (hasFiles || isSwitchingLayout || hashChangeCount > 0) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [activeSection, hasFiles, hashChangeCount, openTool]);

  // Files chosen in a tool's own picker stay with that tool until the user moves
  // on. Then they join the shared selection, opened or not, so the next view can
  // use them.
  function sharePickedFiles(nextSection: SectionId) {
    const picked = pickedFiles.current;

    if (picked !== undefined && picked.toolId !== nextSection) {
      pickedFiles.current = undefined;
      void workspace.addToolFiles(picked.files);
    }
  }

  function getPickHandler(toolId: ToolId): FilesPickedHandler {
    return ({ files, previousFiles, problems }) => {
      // A tool the user has left already shared its files. What becomes of them
      // since is up to the shared selection.
      if (openTool?.id !== toolId) {
        return;
      }

      if (workspace.files.length === 0) {
        pickedFiles.current = { toolId, files };
        return;
      }

      // Files shared earlier are still being opened. A file picked meanwhile
      // joins them at once, as the one this tool should use.
      void workspace.addToolFiles(files, {
        isChoice: openTool.accepts === "one",
        previousFiles,
        problems,
      });
    };
  }

  function startWithFiles(files: readonly File[]) {
    if (activeSection !== "home") {
      window.history.replaceState(null, "", "#home");
      setActiveSection("home");
    }

    void workspace.addFiles(files);
  }

  function getToolFiles(toolId: ToolId) {
    const tool = tools.find(({ id }) => id === toolId);

    return tool === undefined
      ? []
      : getFilesForTool(tool, workspace.readyFiles, workspace.chosenFileId);
  }

  function getCarriedFiles(toolId: ToolId): CarriedFiles | undefined {
    if (!hasFiles) {
      return undefined;
    }

    return {
      available: workspace.files.map(({ file }) => file),
      files: getToolFiles(toolId).map(({ file }) => file),
      isOpen: openTool?.id === toolId,
      isOpening: workspace.isReading,
      onRemoveFile: (file) => {
        const removed = workspace.files.find((item) => item.file === file);

        if (removed !== undefined) {
          workspace.removeFile(removed.id);
        }
      },
    };
  }

  // Only the open tool is shown: with its own file picker while there are no
  // files, and otherwise once it has a file to work on. Hidden tools stay
  // mounted, so returning to one keeps its settings and results.
  function isToolHidden(toolId: ToolId): boolean {
    return (
      openTool?.id !== toolId || (hasFiles && getToolFiles(toolId).length === 0)
    );
  }

  function getToolSectionProps(toolId: ToolId) {
    const isHidden = isToolHidden(toolId);

    return {
      headingRef: hasFiles || isHidden ? undefined : headingRef,
      hidden: isHidden,
      id: toolId,
    };
  }

  return (
    <main
      className={`app-shell${isDraggingFiles ? " app-shell--drag-active" : ""}`}
      {...(hasFiles ? dropTargetProps : {})}
    >
      <header className="topbar">
        <div className="topbar__inner">
          <div className="topbar__identity">
            <a
              aria-current={activeSection === "home" ? "page" : undefined}
              className="brand"
              href="#home"
            >
              LocalFiles.org
            </a>
            <a
              aria-current={activeSection === "privacy" ? "page" : undefined}
              className="header-utility"
              href="#privacy"
            >
              Privacy
            </a>
          </div>
          <ToolMenu openToolId={openTool?.id} />
        </div>
      </header>

      {!hasFiles ? (
        openTool !== undefined ? (
          <ToolHandoverStatus workspace={workspace} />
        ) : activeSection === "redact" ? null : (
          <FileIntake
            headingRef={headingRef}
            onFilesSelected={startWithFiles}
            workspace={workspace}
          />
        )
      ) : openTool === undefined ? (
        <FileDiscovery headingRef={headingRef} workspace={workspace} />
      ) : (
        <CarriedFilesBar
          headingRef={headingRef}
          tool={openTool}
          toolFiles={getToolFiles(openTool.id)}
          workspace={workspace}
        />
      )}

      <div className="current-section visually-hidden" aria-live="polite">
        Current section: {sectionTitle}
      </div>

      <Section {...getToolSectionProps("split")} title="Split PDF">
        <SplitPdfPage
          carried={getCarriedFiles("split")}
          onFilesPicked={getPickHandler("split")}
        />
      </Section>

      <Section {...getToolSectionProps("merge")} title="Merge PDF">
        <MergePdfPage
          carried={getCarriedFiles("merge")}
          onFilesPicked={getPickHandler("merge")}
        />
      </Section>

      <Section {...getToolSectionProps("reorder")} title="Reorder Pages">
        <ReorderPagesPage
          carried={getCarriedFiles("reorder")}
          onFilesPicked={getPickHandler("reorder")}
        />
      </Section>

      <Section {...getToolSectionProps("rotate")} title="Rotate Pages">
        <RotatePagesPage
          carried={getCarriedFiles("rotate")}
          onFilesPicked={getPickHandler("rotate")}
        />
      </Section>

      <Section {...getToolSectionProps("delete")} title="Delete Pages">
        <DeletePagesPage
          carried={getCarriedFiles("delete")}
          onFilesPicked={getPickHandler("delete")}
        />
      </Section>

      <Section {...getToolSectionProps("metadata")} title="Remove Metadata">
        <MetadataRemovalPage
          carried={getCarriedFiles("metadata")}
          onFilesPicked={getPickHandler("metadata")}
        />
      </Section>

      <Section
        hidden={activeSection !== "redact"}
        id="redact"
        title="Redact PDF"
      >
        <PlaceholderPanel title="Redact PDF" status="Unavailable">
          Redaction is not available. It is intentionally withheld because
          visually hiding content without safely removing the underlying PDF
          data would be misleading. Read the{" "}
          <a
            className="limitation-link"
            href="https://github.com/cfarmlett/LocalFiles/blob/main/docs/investigations/redaction.md"
          >
            redaction investigation
          </a>
          .
        </PlaceholderPanel>
      </Section>

      <Section id="privacy" title="Privacy">
        <div className="privacy-grid">
          <PrivacyNote>
            Files are processed locally in your browser.
          </PrivacyNote>
          <PrivacyNote>
            The app has no accounts, tracking, analytics, or telemetry.
          </PrivacyNote>
          <PrivacyNote>
            PDFs are not uploaded to a LocalFiles server.
          </PrivacyNote>
        </div>
        <p className="privacy-hosting">
          Cloudflare hosts this site. It receives connection information, such
          as your IP address and connection errors, but not your PDFs.
        </p>
        <nav className="trust-links" aria-label="Trust and project resources">
          <span>Verify how LocalFiles works:</span>
          <a href="https://github.com/cfarmlett/LocalFiles">Source code</a>
          <a href="https://github.com/cfarmlett/LocalFiles/blob/main/LICENSE">
            Apache 2.0 license
          </a>
          <a href="https://github.com/cfarmlett/LocalFiles/blob/main/PRIVACY.md">
            Privacy details
          </a>
          <a href="https://github.com/cfarmlett/LocalFiles/blob/main/SECURITY.md">
            Security policy
          </a>
        </nav>
      </Section>
    </main>
  );
}

/** Shown while shared files are being opened for a tool that has none yet. */
function ToolHandoverStatus({
  workspace,
}: Readonly<{ workspace: FileWorkspaceController }>) {
  if (!workspace.isReading && workspace.problems.length === 0) {
    return null;
  }

  return (
    <div className="carried-files">
      <div className="carried-files__inner">
        {workspace.isReading ? (
          <p className="workspace__status" role="status">
            Opening your files on this device...
          </p>
        ) : null}
        <FileProblems workspace={workspace} />
      </div>
    </div>
  );
}
