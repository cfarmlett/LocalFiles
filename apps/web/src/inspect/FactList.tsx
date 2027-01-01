import type { Fact, FactGroup, FactStatus } from "./describeInspection";

const statusLabels: Readonly<Record<FactStatus, string | undefined>> = {
  fact: undefined,
  found: "Found",
  none: "None found",
  unknown: "Uncertain",
};

/** What was found, by subject. Everything from the document is shown as plain text. */
export function FactList({
  groups,
}: Readonly<{ groups: readonly FactGroup[] }>) {
  return (
    <div className="fact-groups">
      {groups.map(({ facts, title }) => (
        <section aria-label={title} className="fact-group" key={title}>
          <h3>{title}</h3>
          <ul className="fact-list">
            {facts.map((fact) => (
              <FactRow fact={fact} key={fact.title} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FactRow({ fact }: Readonly<{ fact: Fact }>) {
  const { details = [], note, status, summary, title } = fact;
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
      {details.length === 0 ? (
        <div className="fact__heading">{heading}</div>
      ) : (
        <details>
          <summary className="fact__heading">{heading}</summary>
          <dl className="fact__details">
            {details.map(({ label: detail, value }, index) => (
              <div key={index}>
                <dt>
                  <bdi>{detail}</bdi>
                </dt>
                {value === undefined ? null : (
                  <dd>
                    <bdi>{value}</bdi>
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </details>
      )}
      {note === undefined ? null : <p className="fact__note">{note}</p>}
    </li>
  );
}
