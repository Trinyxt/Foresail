import { File, X } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { imageUrl } from "../lib/files";
import type { Attachment } from "../lib/types";

/** An attached file: pictures show themselves, everything else its name. */
export function FileChip({ file, onRemove, large }: { file: Attachment; onRemove?: () => void; large?: boolean }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let here = true;
    if (file.image) imageUrl(file).then((u) => here && setUrl(u), () => {});
    return () => void (here = false);
  }, [file.path]);
  return (
    <div className="group/file relative" title={file.source ?? file.path}>
      {url ? (
        <img src={url} alt={file.name} draggable={false} className={`rounded-lg object-cover ring-1 ring-line ${large ? "max-h-56 max-w-80" : "size-16"}`} />
      ) : (
        <div className={`flex max-w-60 items-center gap-2 rounded-lg px-3 text-sm ring-1 ring-line ${large ? "h-9" : "h-16"}`}>
          <File size={17} className="shrink-0 text-soft" />
          <span className="truncate">{file.name}</span>
        </div>
      )}
      {onRemove && (
        <button type="button" aria-label={`Remove ${file.name}`} onClick={onRemove} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-accent text-on-accent opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100">
          <X size={11} weight="bold" />
        </button>
      )}
    </div>
  );
}
