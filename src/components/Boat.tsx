import { HULL, JIB, SAIL, WAVE } from "../lib/boat";

/** The logo's boat without its blue square. Its colours suit the page once `--landed` is 1, and the open sea while it's 0. */
export function Boat() {
  return (
    <>
      <path d={SAIL} style={{ fill: "color-mix(in oklab, var(--boat-sail) calc(var(--landed, 1) * 100%), #fff)" }} />
      <path d={JIB} fill="#ffc419" />
      <path d={HULL} style={{ fill: "color-mix(in oklab, var(--boat-hull) calc(var(--landed, 1) * 100%), #012369)" }} />
    </>
  );
}

/** The water it sits on. */
export const Wave = () => <path d={WAVE} fill="none" stroke="var(--boat-wave)" strokeWidth="34" strokeLinecap="round" />;

/** Where the boat stays, above the heading. After an update it sails here, and this one is hidden until it arrives. */
export function Mooring() {
  return <svg aria-hidden data-mooring viewBox="255 236 744 750" className="mx-auto mb-5 h-20 [@media(max-height:700px)]:hidden"><Boat /><Wave /></svg>;
}
