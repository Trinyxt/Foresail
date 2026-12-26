/** The boat in the logo, in the logo's own measurements. */
export const SAIL = "M642 246 C590 410 470 590 319 702 H642 Z";
export const JIB = "M681 330 C790 415 880 550 919 702 H681 Q690 515 681 330 Z";
export const HULL = "M295 746 H959 Q976 746 971 766 C940 840 880 901 810 901 H445 C375 901 315 840 283 766 Q278 746 295 746 Z";
export const WAVE = "M272 942 C290 936 308 933 328 933 C395 933 420 969 485 969 C550 969 565 935 628 935 C692 935 712 969 777 969 C842 969 862 933 928 933 C948 933 964 936 981 942";

/** How high the water is at `x`. Still, it's the wave in the logo. Rough, it's longer, taller and moving. */
export const water = (x: number, rough: number, drift: number) => 951 - (18 + 22 * rough) * Math.cos((2 * Math.PI * (x - 628)) / (300 + 240 * rough) - drift);
