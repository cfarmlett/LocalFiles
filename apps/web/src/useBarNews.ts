import { useEffect, useRef, type RefObject } from "react";

/** Makes sure that a new PDF, or why there is none, is noticed in the bar. */
export function useBarNews({
  problem,
  url,
}: Readonly<{
  problem: string | undefined;
  url: string | undefined;
}>): Readonly<{
  barRef: RefObject<HTMLDivElement | null>;
  downloadRef: RefObject<HTMLAnchorElement | null>;
}> {
  const barRef = useRef<HTMLDivElement>(null);
  const downloadRef = useRef<HTMLAnchorElement>(null);

  // The button that was pressed gives way to the link, so focus follows it.
  useEffect(() => {
    if (url !== undefined) {
      downloadRef.current?.focus({ preventScroll: true });
    }
  }, [url]);

  // The bar stays below the start of its list. If hardly more than that can be
  // seen, the end of the bar cannot, just when there is something new in it.
  useEffect(() => {
    if (url !== undefined || problem !== undefined) {
      barRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [problem, url]);

  return { barRef, downloadRef };
}
