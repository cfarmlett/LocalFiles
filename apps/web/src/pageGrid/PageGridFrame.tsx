import type { ReactNode } from "react";

import { formatCount } from "../fileWorkspace";
import { Icon } from "../icons";
import type { PageGridLayout } from "./pageGridLayout";
import "./pageGrid.css";

export type PageGridFrameProps = Readonly<{
  /** The grid itself, and anything that belongs to it. */
  children: ReactNode;
  /** What the pages are for, beside the controls. */
  hint?: ReactNode;
  layout: PageGridLayout;
  onSizeStepChange: (step: number) => void;
}>;

/**
 * Surrounds a grid of pages with the controls for the size of the pages. They stay
 * in view as long as the pages do, because a long document has no end nearby.
 */
export function PageGridFrame({
  children,
  hint,
  layout: { columns, size },
  onSizeStepChange,
}: PageGridFrameProps) {
  return (
    <div className="page-grid-frame">
      <div className="page-grid-frame__hint">{hint}</div>
      <div aria-label="Page size" className="page-size" role="group">
        <span aria-hidden="true" className="page-size__label">
          Page size
        </span>
        <SizeButton
          icon="minus"
          isDisabled={size.step <= size.smallest}
          label="Smaller pages"
          onClick={() => onSizeStepChange(size.step - 1)}
        />
        <SizeButton
          icon="plus"
          isDisabled={size.step >= size.largest}
          label="Larger pages"
          onClick={() => onSizeStepChange(size.step + 1)}
        />
        <span aria-live="polite" className="visually-hidden">
          {formatCount(columns, "page")} across
        </span>
      </div>
      {children}
    </div>
  );
}

type SizeButtonProps = Readonly<{
  icon: "minus" | "plus";
  /** Keeps the focus, so that reaching the last size does not lose it. */
  isDisabled: boolean;
  label: string;
  onClick: () => void;
}>;

function SizeButton({ icon, isDisabled, label, onClick }: SizeButtonProps) {
  return (
    <button
      aria-disabled={isDisabled}
      aria-label={label}
      className="page-size__button"
      onClick={isDisabled ? undefined : onClick}
      title={label}
      type="button"
    >
      <Icon name={icon} />
    </button>
  );
}
