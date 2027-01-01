import { useState } from "react";

import type { Fact, FactGroup, FactStatus } from "./describeInspection";
import { DetailList, EntryList, type ShowPage } from "./EntryList";

const statusLabels: Readonly<Record<FactStatus, string | undefined>> = {
  fact: undefined,
  found: "Found",
  none: "None found",
  unknown: "Uncertain",
};

export type FactListProps = Readonly<{
  groups: readonly FactGroup[];
  onShowPage: ShowPage;
}>;

/** What was found, by subject. Everything from the document is shown as plain text. */
export function FactList({ groups, onShowPage }: FactListProps) {
  return (
    <div className="fact-groups">
      {groups.map(({ facts, title }) => (
        <section aria-label={title} className="fact-group" key={title}>
          <h3>{title}</h3>
          <ul className="fact-list">
            {facts.map((fact) => (
              <FactRow fact={fact} key={fact.title} onShowPage={onShowPage} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FactRow({
  fact,
  onShowPage,
}: Readonly<{ fact: Fact; onShowPage: ShowPage }>) {
  const { details = [], entryGroups = [], note, status, summary, title } = fact;
  const [isOpen, setIsOpen] = useState(false);
  const label = statusLabels[status];
  const heading = (
    <>
      <span className="fact__title">{title}</span>
      {label === undefined ? null : (
        <span className={`fact__status fact__status--${status}`}>{label}</span>
      )}
      {summary === label ? null : (
        <span className="fact__summary">{summary}</span>
      )}
    </>
  );

  return (
    <li className="fact" data-fact={title}>
      {details.length === 0 && entryGroups.length === 0 ? (
        <div className="fact__heading">{heading}</div>
      ) : (
        <details onToggle={(event) => setIsOpen(event.currentTarget.open)}>
          <summary className="fact__heading">{heading}</summary>
          {details.length === 0 ? null : <DetailList details={details} />}
          {/* There can be thousands, so they exist only while they are shown. */}
          {isOpen && entryGroups.length > 0 ? (
            <EntryList
              groups={entryGroups}
              label={title}
              onShowPage={onShowPage}
            />
          ) : null}
        </details>
      )}
      {note === undefined ? null : <p className="fact__note">{note}</p>}
    </li>
  );
}
