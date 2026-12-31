export type Node = { type: string; value?: string; tagName?: string; properties?: object; children?: Node[] };

/** Keeps the new lines of what was typed, which Markdown would run together. */
export function asTyped() {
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
