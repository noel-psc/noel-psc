import { useLayoutEffect, useRef } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

export default function NoteMath({ latex, block }: { latex: string; block: boolean }) {
  const container = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    katex.render(latex, container.current!, {
      displayMode: block,
      throwOnError: false,
      trust: false,
      maxSize: 20,
      maxExpand: 1000,
    });
  }, [latex, block]);
  return <span ref={container} />;
}
