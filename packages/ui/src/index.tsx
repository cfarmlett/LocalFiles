import type { ReactNode, Ref } from "react";

export type SectionProps = Readonly<{
  id: string;
  title: string;
  children: ReactNode;
  /** Lets the page move focus to the heading when the section is opened. */
  headingRef?: Ref<HTMLHeadingElement>;
  hidden?: boolean;
}>;

export function Section({
  id,
  title,
  children,
  headingRef,
  hidden = false,
}: SectionProps) {
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="section"
      hidden={hidden}
      id={id}
    >
      <div className="section__inner">
        <h2
          id={`${id}-title`}
          ref={headingRef}
          tabIndex={headingRef === undefined ? undefined : -1}
        >
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

export type PlaceholderPanelProps = Readonly<{
  title: string;
  status: string;
  children: ReactNode;
}>;

export function PlaceholderPanel({
  title,
  status,
  children,
}: PlaceholderPanelProps) {
  return (
    <article className="placeholder-panel">
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
      <span className="status-label">{status}</span>
    </article>
  );
}

export type PrivacyNoteProps = Readonly<{
  children: ReactNode;
}>;

export function PrivacyNote({ children }: PrivacyNoteProps) {
  return <p className="privacy-note">{children}</p>;
}
