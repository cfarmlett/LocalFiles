import { useState } from "react";

import type { Detail, Entry, EntryGroup } from "./describeInspection";

/** Shows a page. The button is where the user may want to return to. */
export type ShowPage = (pageNumber: number, button: HTMLElement) => void;

/** More are added on request, so that opening a long list does not take long. */
const entriesAtOnce = 500;
const shortLength = 240;

export type EntryListProps = Readonly<{
  groups: readonly EntryGroup[];
  label: string;
  onShowPage: ShowPage;
}>;

/** A scrolling list of what is in a document, each with its page if it is known. */
export function EntryList({ groups, label, onShowPage }: EntryListProps) {
  const hasPages = groups.some(({ entries }) =>
    entries.some(({ pageNumber }) => pageNumber !== undefined),
  );

  return (
    <div
      aria-label={label}
      className={`fact__entries${hasPages ? "" : " fact__entries--no-pages"}`}
      role="group"
    >
      {groups.map((group, index) => (
        <EntrySection group={group} key={index} onShowPage={onShowPage} />
      ))}
    </div>
  );
}

function EntrySection({
  group: { entries, title },
  onShowPage,
}: Readonly<{ group: EntryGroup; onShowPage: ShowPage }>) {
  const [shownCount, setShownCount] = useState(entriesAtOnce);

  return (
    <section>
      {title === undefined ? null : (
        <h4>
          {title}
          {entries.length === 0 ? null : <span> {entries.length}</span>}
        </h4>
      )}
      {entries.length === 0 ? null : (
        <ul>
          {entries.slice(0, shownCount).map((entry, index) => (
            <EntryRow entry={entry} key={index} onShowPage={onShowPage} />
          ))}
        </ul>
      )}
      {entries.length <= shownCount ? null : (
        <button
          className="button-secondary"
          onClick={() => setShownCount(shownCount + entriesAtOnce)}
          type="button"
        >
          Show {Math.min(entriesAtOnce, entries.length - shownCount)} more
        </button>
      )}
    </section>
  );
}

function EntryRow({
  entry: { getDetails, label, note, pageNumber, targetPage, text },
  onShowPage,
}: Readonly<{ entry: Entry; onShowPage: ShowPage }>) {
  const [details, setDetails] = useState<readonly Detail[]>();

  return (
    <li className="entry">
      {pageNumber === undefined ? (
        <span className="entry__no-page" />
      ) : (
        <PageButton
          name={label === "Link to" ? `Link to page ${targetPage}` : label}
          onShowPage={onShowPage}
          pageNumber={pageNumber}
        />
      )}
      <div className="entry__content">
        <p>
          <bdi className="entry__label">{label}</bdi>{" "}
          {targetPage === undefined ? null : (
            <PageButton
              name="where the link leads"
              onShowPage={onShowPage}
              pageNumber={targetPage}
            />
          )}
        </p>
        {text === undefined ? null : <LongText text={text} />}
        {note === undefined ? null : <p className="entry__note">{note}</p>}
        {getDetails === undefined ? null : (
          <details
            onToggle={(event) => {
              if (event.currentTarget.open) {
                setDetails(getDetails());
              }
            }}
          >
            <summary>Show its metadata</summary>
            {details === undefined ? null : <DetailList details={details} />}
          </details>
        )}
      </div>
    </li>
  );
}

function PageButton({
  name,
  onShowPage,
  pageNumber,
}: Readonly<{ name: string; onShowPage: ShowPage; pageNumber: number }>) {
  return (
    <button
      aria-label={`Page ${pageNumber}: ${name}`}
      className="page-link"
      onClick={(event) => onShowPage(pageNumber, event.currentTarget)}
      type="button"
    >
      Page {pageNumber}
    </button>
  );
}

export function DetailList({
  details,
}: Readonly<{ details: readonly Detail[] }>) {
  return (
    <dl className="fact__details">
      {details.map(({ label, value }, index) => (
        <div key={index}>
          <dt>
            <bdi>{label}</bdi>
          </dt>
          {value === undefined ? null : (
            <dd>
              <LongText text={value} />
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

/** Words from the document. Only their beginning, until the user wants the rest. */
function LongText({ text }: Readonly<{ text: string }>) {
  const [isWhole, setIsWhole] = useState(false);
  const beginning = text
    .split("\n")
    .slice(0, 4)
    .join("\n")
    .slice(0, shortLength)
    // Not half of a character.
    .replace(/[\uD800-\uDBFF]$/, "");
  const isLong = text.length - beginning.length > 20;

  return (
    <p className="long-text">
      <bdi>{isLong && !isWhole ? `${beginning.trimEnd()}…` : text}</bdi>
      {isLong ? (
        <button
          aria-expanded={isWhole}
          className="text-button"
          onClick={() => setIsWhole(!isWhole)}
          type="button"
        >
          {isWhole ? "Show less" : "Show all"}
        </button>
      ) : null}
    </p>
  );
}
