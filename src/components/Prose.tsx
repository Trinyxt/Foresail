import { memo, useRef, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openLink } from "../lib/native";
import { CopyButton } from "./ui";

const COMPONENTS: Components = { pre: CodeBlock, a: ({ href, children }) => <a href={href} onClick={(e) => (e.preventDefault(), href && openLink(href))}>{children}</a> };
const PLUGINS = [remarkGfm];

const Part = memo(function Part({ text }: { text: string }) {
  return <Markdown remarkPlugins={PLUGINS} components={COMPONENTS}>{text}</Markdown>;
});

/** An agent's reply, formatted. While it's still being written, the paragraphs that are done aren't read again for every word. */
export function Prose({ text, live }: { text: string; live?: boolean }) {
  const at = live ? settled(text) : 0;
  return at ? <><Part text={text.slice(0, at)} /><Part text={text.slice(at)} /></> : <Part text={text} />;
}

/** Where the paragraph being written starts. Lists and code that carry on past a blank line stay whole. */
function settled(text: string) {
  let at = 0;
  let from = 0;
  let fence = "";
  let blank = false;
  for (const line of text.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (!fence && blank && /^[^\s\-*+>|\d]/.test(line)) at = from;
    if (mark && !fence) fence = mark;
    else if (mark && mark.startsWith(fence)) fence = "";
    blank = !line.trim();
    from += line.length + 1;
  }
  return at;
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const code = useRef<HTMLPreElement>(null);
  return (
    <div className="group/code relative">
      <pre ref={code}>{children}</pre>
      <CopyButton label="Copy code" text={() => code.current?.textContent?.trimEnd() ?? ""} className="absolute top-1.5 right-1.5 bg-sunk opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100" />
    </div>
  );
}
