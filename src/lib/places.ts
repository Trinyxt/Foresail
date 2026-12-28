/** Folders on other computers. They're written as an address, so everything that takes a folder can take one of these. */

/** "ssh://me@box:22/home/me/app" in its parts. Nothing for a folder on this computer. */
export function placeOf(path: string) {
  const [, host, folder] = /^ssh:\/\/([^/]+)(\/.*)$/.exec(path) ?? [];
  return host ? { host, folder } : undefined;
}

export const isRemote = (path: string) => path.startsWith("ssh://");
export const onHost = (host: string, folder: string) => `ssh://${host}${folder}`;

/** How a folder reads to a person. */
export function placeName(path: string) {
  const place = placeOf(path);
  return place ? `${place.folder} on ${place.host}` : path;
}

/** The folder as the agent working in it knows it. */
export const insideOf = (path: string) => placeOf(path)?.folder ?? path;
