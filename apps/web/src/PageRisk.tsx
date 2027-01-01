import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceFile } from "./fileWorkspace";

export type ReviewScope = readonly WorkspaceFile[] | undefined;

type Review = Readonly<
  { sourceName: string } & (
    | { tool: "split"; affected: readonly string[]; total: number }
    | { tool: "organize"; filename: string; deleted: number }
  )
>;

/** A refusal belongs to one attempt in the visible workspace. Keep the retry
 * (including any returned worker buffer) out of React's render history. */
export function usePageRisk(workspaceFiles: ReviewScope) {
  const generation = useRef(0);
  const retry = useRef<
    { run: () => void; release?: () => void; hash: string } | undefined
  >(undefined);
  const [review, setReview] = useState<Review>();
  const [open, setOpen] = useState(false);
  const createButton = useRef<HTMLButtonElement>(null);

  function discardRetry() {
    generation.current++;
    retry.current?.release?.();
    retry.current = undefined;
  }

  const clear = useCallback(() => {
    discardRetry();
    setReview(undefined);
    setOpen(false);
  }, []);

  // The workspace replaces this list on intake, even before it reads a file.
  // A hidden tool has no list, even if its results remain mounted.
  useLayoutEffect(() => {
    clear();
    return discardRetry;
  }, [workspaceFiles, clear]);

  function begin() {
    clear();
    const attempt = generation.current;
    const hash = window.location.hash;
    return (details: Review, run: () => void, release?: () => void) => {
      if (workspaceFiles !== undefined && generation.current === attempt) {
        retry.current = { run, release, hash };
        setReview(details);
      } else {
        release?.();
      }
    };
  }

  function finish(confirmed: boolean) {
    const pending = retry.current;
    if (confirmed && pending && pending.hash === window.location.hash) {
      retry.current = undefined;
      clear();
      pending.run();
      return;
    }
    clear();
    createButton.current?.focus({ preventScroll: true });
  }

  const available = review !== undefined && workspaceFiles !== undefined;
  return {
    begin,
    clear,
    createButton,
    action: available ? (
      <button
        className="organize-bar__link"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Review risk
      </button>
    ) : null,
    dialog:
      available && open ? (
        <RiskDialog review={review} onFinish={finish} />
      ) : null,
  };
}

function RiskDialog({
  review,
  onFinish,
}: {
  review: Review;
  onFinish: (confirmed: boolean) => void;
}) {
  const title = useId();
  const description = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [accepted, setAccepted] = useState(false);
  const split = review.tool === "split";
  function dismiss() {
    dialog.current?.close();
    onFinish(false);
  }
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus({ preventScroll: true });
    element.scrollTop = 0;
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="page-risk"
      aria-labelledby={title}
      aria-describedby={description}
      onKeyDown={(event) => {
        event.stopPropagation();
        // WebKit can undo a range edit behind a modal even with focus on
        // Cancel. Block native history as well as the tool's shortcuts.
        if (
          (event.ctrlKey || event.metaKey) &&
          ["z", "y"].includes(event.key.toLowerCase())
        ) {
          event.preventDefault();
        }
      }}
      onDragEnter={(event) => event.stopPropagation()}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) onFinish(false);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className="page-risk__body" tabIndex={0}>
        <h2 id={title}>
          {split
            ? "Some files may contain content from other pages"
            : "Content from deleted pages may remain"}
        </h2>
        <div id={description}>
          {split ? (
            <>
              <p>
                We can’t tell which pages some shared content in{" "}
                <bdi>{review.sourceName}</bdi> belongs to. These files may
                contain text or pictures from pages outside their range.
              </p>
              <ul>
                {review.affected.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p>
                You may not see it, but someone could recover it.
                {review.total > 1 ? " The ZIP will include these files." : ""}
              </p>
              <p>
                <strong>Cancel if those pages must stay private.</strong>
              </p>
            </>
          ) : (
            <>
              <p>
                We can’t tell which shared content in{" "}
                <bdi>{review.sourceName}</bdi> belongs to the deleted pages.
                Text or pictures from them may stay in the new PDF, where
                someone could recover them. You can’t check this by looking at
                the PDF.
              </p>
              <p>
                <bdi>{review.filename}</bdi> · {review.deleted}{" "}
                {review.deleted === 1 ? "page" : "pages"} deleted
              </p>
              <p>
                <strong>Cancel if the deleted pages must stay private.</strong>
              </p>
            </>
          )}
        </div>
        <label>
          <input
            type="checkbox"
            checked={accepted}
            onChange={(event) => setAccepted(event.currentTarget.checked)}
          />
          {split
            ? "I understand that these files may contain recoverable content from other pages."
            : "I understand that content from deleted pages may be recoverable."}
        </label>
      </div>
      <div className="page-risk__actions">
        <button
          className="button-secondary"
          ref={cancel}
          type="button"
          onClick={dismiss}
        >
          Cancel
        </button>
        <button
          disabled={!accepted}
          type="button"
          onClick={() => onFinish(true)}
        >
          {split ? "Create split files anyway" : "Create PDF anyway"}
        </button>
      </div>
    </dialog>
  );
}
