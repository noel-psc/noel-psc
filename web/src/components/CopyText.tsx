import { useLayoutEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import "./CopyText.css";

type CopySource = string | (() => string);

export function CopyText({ label, text }: { label: string; text: CopySource }) {
  const [result, setResult] = useState<{ source: CopySource; manual?: string }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const attempt = useRef(0);
  const current = result?.source === text ? result : undefined;
  const copied = current && !current.manual;

  useLayoutEffect(() => {
    if (!current) return;
    if (field.current) {
      field.current.focus();
      return;
    }
    const timer = window.setTimeout(() => setResult(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [current]);

  async function copy() {
    const id = ++attempt.current;
    const value = typeof text === "function" ? text() : text;
    setResult(undefined);
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if (id === attempt.current) setResult({ source: text, manual: value });
      return;
    }
    if (id === attempt.current) setResult({ source: text });
  }

  return <>
    <button type="button" className="site-control copy-text" aria-label={label} onClick={copy}>
      {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
      <span className="copy-text-label">
        <span className={copied ? "invisible" : undefined}>{label}</span>
        {copied && <span>已复制</span>}
      </span>
    </button>
    <span className="sr-only" role="status">{copied && "已复制到剪贴板。"}</span>
    {current?.manual && <label className="copy-text-manual">浏览器未允许复制，请手动复制下方文字。
      <textarea ref={field} className="site-input" readOnly rows={5} spellCheck={false} value={current.manual} onFocus={event => event.currentTarget.select()} />
    </label>}
  </>;
}
