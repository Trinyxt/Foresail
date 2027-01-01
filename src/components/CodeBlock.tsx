import { isValidElement, useMemo, type ReactNode } from "react";
import { languageOf, pieces } from "../lib/code";
import { CopyButton } from "./ui";

/** Code in a message, on the computer and on the phone: what it's in, a button to copy it, and its parts in colour. */
export function CodeBlock({ children }: { children?: ReactNode }) {
  const inside = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : null;
  const text = typeof inside?.children === "string" ? inside.children.replace(/\n$/, "") : "";
  const said = /language-(\S+)/.exec(inside?.className ?? "")?.[1];
  const language = useMemo(() => languageOf(said, text), [said, text]);
  const parts = useMemo(() => pieces(text, language), [text, language]);
  const short = !text.includes("\n");
  const copy = <CopyButton label="Copy code" text={() => text} />;
  // A single line can be a path or an address, which leads there.
  const code = short && parts.length < 2 ? children : <code>{parts.map((p, i) => (p.kind ? <span key={i} className={`code-${p.kind}`}>{p.text}</span> : p.text))}</code>;
  if (short) return <div className="code-block flex items-center pr-1.5"><pre className="min-w-0 flex-1">{code}</pre>{copy}</div>;
  return (
    <div className="code-block">
      <div className="flex h-9 items-center justify-between border-b border-line pr-1.5 pl-4 text-[13px] text-soft select-none"><span className="truncate">{language || "Code"}</span>{copy}</div>
      <pre>{code}</pre>
    </div>
  );
}
