import { ImageBroken } from "@phosphor-icons/react";
import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openLink } from "../lib/native";
import { loadPicture, pictureFile, readablePaths } from "../lib/pictures";
import { CopyButton } from "./ui";

/** The folder of the chat a reply is in, which its pictures are found from. */
export const Folder = createContext("");

const COMPONENTS: Components = { pre: CodeBlock, a: ({ href, children }) => <a href={href} onClick={(e) => (e.preventDefault(), href && openLink(href))}>{children}</a>, img: ({ src, alt }) => <Picture src={String(src ?? "")} alt={alt ?? ""} /> };
/** Paths on this PC look like an unknown kind of link, and would be taken out. */
const address = (url: string, key: string) => (key === "src" && pictureFile(url, "") ? url : defaultUrlTransform(url));
const PLUGINS = [remarkGfm];

const Part = memo(function Part({ text }: { text: string }) {
  return <Markdown remarkPlugins={PLUGINS} components={COMPONENTS} urlTransform={address}>{readablePaths(text)}</Markdown>;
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

/** A picture in a reply, from the web or from this PC. */
function Picture({ src, alt }: { src: string; alt: string }) {
  const cwd = useContext(Folder);
  const file = pictureFile(src, cwd);
  const [url, setUrl] = useState<string | null>(file ? "" : src || null);
  useEffect(() => {
    if (!file) return setUrl(src || null);
    let here = true;
    loadPicture(file).then((u) => here && setUrl(u), () => here && setUrl(null));
    return () => void (here = false);
  }, [file, src]);
  if (url) return <img src={url} alt={alt} title={file ?? undefined} draggable={false} onError={() => setUrl(null)} className="my-1 max-h-[480px] max-w-full rounded-lg object-contain ring-1 ring-line" />;
  if (url === "") return <span role="status" className="text-soft">Loading picture</span>;
  return (
    <span title={file ?? src} className="inline-flex max-w-full items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-soft ring-1 ring-line">
      <ImageBroken size={17} className="shrink-0" /><span className="min-w-0 truncate">{alt ? `${alt}: this picture can't be found any more` : "This picture can't be found any more"}</span>
    </span>
  );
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
