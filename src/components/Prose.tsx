import { File, FolderSimple, ImageBroken } from "@phosphor-icons/react";
import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openLink } from "../lib/native";
import { isRemote } from "../lib/places";
import { loadPicture, pictureFile, readablePaths } from "../lib/pictures";
import { cutPaths, endings, knownPath, lookUp, showPath, whereTo, type There } from "../lib/paths";
import { CopyButton } from "./ui";

/** The folder of the chat a reply is in, which its pictures are found from. */
export const Folder = createContext("");

const COMPONENTS: Components = { pre: CodeBlock, a: Link, code: Code, span: Words, img: ({ src, alt }) => <Picture src={String(src ?? "")} alt={alt ?? ""} /> };
const BARE: Components = { ...COMPONENTS, img: () => null };
/** Paths on this PC look like an unknown kind of link, and would be taken out. */
const address = (url: string, key: string) => ((key === "src" && pictureFile(url, "")) || (key === "href" && /^(?:file:\/{2,3})?[a-z]:[\\/]/i.test(url)) ? url : defaultUrlTransform(url));
const PLUGINS = [remarkGfm];
const TYPED = [remarkGfm, asTyped];
const AFTER = [findPaths];

const Part = memo(function Part({ text, typed, bare }: { text: string; typed?: boolean; bare?: boolean }) {
  return <Markdown remarkPlugins={typed ? TYPED : PLUGINS} rehypePlugins={AFTER} components={bare ? BARE : COMPONENTS} urlTransform={address}>{readablePaths(text)}</Markdown>;
});

/** Something a person typed, formatted. Every new line stays one, and tags are shown as they were written. */
export const Typed = ({ text }: { text: string }) => <Part text={text} typed />;

/** An agent's reply, formatted. While it's still being written, the paragraphs that are done aren't read again for every word. */
export function Prose({ text, live, pictures = true }: { text: string; live?: boolean; pictures?: boolean }) {
  if (!pictures) return <Part text={text} bare />;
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

type Node = { type: string; value?: string; tagName?: string; properties?: object; children?: Node[] };

/** Keeps the new lines of what was typed, which Markdown would run together. */
function asTyped() {
  const lines = (text: string) => text.split("\n").flatMap((value, i): Node[] => [...(i ? [{ type: "break" }] : []), ...(value ? [{ type: "text", value }] : [])]);
  const walk = (node: Node, inline: boolean) => {
    node.children = node.children?.flatMap((c) => {
      if (c.type === "text") return lines(c.value!);
      if (c.type === "html") return inline ? lines(c.value!) : [{ type: "paragraph", children: lines(c.value!) }];
      walk(c, !["root", "blockquote", "list", "listItem"].includes(c.type));
      return [c];
    });
  };
  return (tree: Node) => walk(tree, false);
}

/** Marks what may be a folder or file in ordinary words. Whether it's there is found out once it's on screen. */
function findPaths() {
  const walk = (node: Node) => {
    node.children = node.children?.flatMap((c) => {
      if (c.type === "text") return cutPaths(c.value!).map((p): Node => (p.path ? { type: "element", tagName: "span", properties: {}, children: [{ type: "text", value: p.text }] } : { type: "text", value: p.text }));
      if (c.tagName !== "a" && c.tagName !== "code") walk(c);
      return [c];
    });
  };
  return (tree: Node) => walk(tree);
}

/** Code in a link is a link already. */
const Linked = createContext(false);

/** The first of these that's on this PC. */
function useThere(paths: string[]) {
  const key = paths.join("\n");
  const path = paths.find((p) => knownPath(p));
  const [, look] = useState(0);
  useEffect(() => {
    let here = true;
    if (paths.some((p) => knownPath(p) === undefined)) Promise.all(paths.map(lookUp)).then(() => here && look((n) => n + 1));
    return () => void (here = false);
  }, [key]);
  return { found: path ? { path, there: knownPath(path)! } : null, again: () => look((n) => n + 1) };
}

function PathLink({ path, there, gone, children }: { path: string; there: There; gone: () => void; children: ReactNode }) {
  const show = async () => (await showPath(path)) || gone();
  const Icon = there === "folder" ? FolderSimple : File;
  return (
    <a role="link" tabIndex={0} title={`${there === "folder" ? "Open in File Explorer" : "Show in File Explorer"}\n${path}`} onClick={show} onKeyDown={(e) => e.key === "Enter" && show()}>
      <Icon aria-hidden className="mr-1 inline size-[1.05em] align-[-0.16em] text-soft" />{children}
    </a>
  );
}

/** Words that start with a path, which ends where the longest one that exists does. */
function Words({ children }: { children?: ReactNode }) {
  const text = typeof children === "string" ? children : "";
  const cwd = useContext(Folder);
  const ends = text && !isRemote(cwd) ? endings(text) : [];
  const { found, again } = useThere(ends);
  if (!found) return <>{children}</>;
  return <><PathLink {...found} gone={again}>{found.path}</PathLink>{text.slice(found.path.length)}</>;
}

/** Code that's only an address or a path leads there. */
function Code({ children, className }: { children?: ReactNode; className?: string }) {
  const cwd = useContext(Folder);
  const linked = useContext(Linked);
  const text = typeof children === "string" ? children.trim() : "";
  const url = /^https?:\/\/\S+$/i.test(text) ? text : /^(?:localhost|127\.0\.0\.1):\d+(?:\/\S*)?$/i.test(text) ? `http://${text}` : "";
  const path = linked || url ? null : whereTo(text, cwd);
  const { found, again } = useThere(path ? [path] : []);
  const code = <code className={className}>{children}</code>;
  if (url && !linked) return <Link href={url}>{code}</Link>;
  return found ? <PathLink {...found} gone={again}>{code}</PathLink> : code;
}

/** A web address opens in the browser. Agents also link to files, which are shown where they are. */
function Link({ href = "", children }: { href?: string; children?: ReactNode }) {
  const cwd = useContext(Folder);
  const web = /^https?:/i.test(href);
  const path = web ? null : whereTo(href, cwd);
  const { found, again } = useThere(path ? [path] : []);
  const inside = <Linked.Provider value={true}>{children}</Linked.Provider>;
  if (found) return <PathLink {...found} gone={again}>{inside}</PathLink>;
  return web ? <a href={href} title={href} onClick={(e) => (e.preventDefault(), openLink(href))}>{inside}</a> : <>{inside}</>;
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
