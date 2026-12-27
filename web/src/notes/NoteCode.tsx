import type { ReactNode } from "react";
import { lowlight } from "./highlight";

export default function NoteCode({ code, language }: { code: string; language?: string }) {
  const tree = language && lowlight.registered(language)
    ? lowlight.highlight(language, code)
    : lowlight.highlightAuto(code);
  return tree.children.map(function renderToken(token, key): ReactNode {
    if (token.type === "text") return token.value;
    if (token.type !== "element" || token.tagName !== "span") return null;
    const classes = token.properties.className;
    return (
      <span key={key} className={Array.isArray(classes) ? classes.join(" ") : undefined}>
        {token.children.map(renderToken)}
      </span>
    );
  });
}
