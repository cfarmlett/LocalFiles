import { useEffect, useId, useRef, useState } from "react";

export type PositionFormProps = Readonly<{
  label: string;
  onCancel: () => void;
  /** Returns what is wrong with the text, if anything. */
  onSubmit: (text: string) => string | undefined;
  placeholder: string;
  submitLabel: string;
}>;

/** Asks for places in the order by their numbers. */
export function PositionForm({
  label,
  onCancel,
  onSubmit,
  placeholder,
  submitLabel,
}: PositionFormProps) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const problemId = `${id}-problem`;

  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);

  return (
    <form
      className="organize-bar__form"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onCancel();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        setProblem(onSubmit(text));
      }}
    >
      <label htmlFor={id}>{label}</label>
      <input
        aria-describedby={problemId}
        aria-invalid={problem !== undefined}
        autoComplete="off"
        id={id}
        onChange={(event) => setText(event.currentTarget.value)}
        placeholder={placeholder}
        ref={inputRef}
        value={text}
      />
      <button type="submit">{submitLabel}</button>
      <button className="button-secondary" onClick={onCancel} type="button">
        Cancel
      </button>
      <p id={problemId} role="alert">
        {problem}
      </p>
    </form>
  );
}
