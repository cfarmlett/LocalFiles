const paths = {
  close: "M6 6l12 12M18 6L6 18",
  delete: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  down: "M12 5v14M6 13l6 6 6-6",
  earlier: "M19 12H5M11 6l-6 6 6 6",
  grip: "M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01",
  later: "M5 12h14M13 6l6 6-6 6",
  magnify: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L21 21",
  minus: "M5 12h14",
  moveTo: "M4 5v14M20 12H8M14 6l6 6-6 6",
  plus: "M12 5v14M5 12h14",
  redo: "M20 8H9a5 5 0 0 0 0 10h6M16 4l4 4-4 4",
  turnLeft: "M4 4v6h6M4.5 10a8 8 0 1 1-.5 4",
  turnRight: "M20 4v6h-6M19.5 10a8 8 0 1 0 .5 4",
  up: "M12 19V5M6 11l6-6 6 6",
  undo: "M4 8h11a5 5 0 0 1 0 10H9M8 4L4 8l4 4",
} as const;

export type IconName = keyof typeof paths;

/** Decorative: every button that shows an icon also has a name in text. */
export function Icon({ name }: Readonly<{ name: IconName }>) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="20"
    >
      <path d={paths[name]} />
    </svg>
  );
}
