import localFont from "next/font/local";

// Overdrive type: Chakra Petch for labels, numbers and headings; IBM Plex Sans for body copy.
// Both are self-hosted (latin subset, SIL OFL; licenses in ./fonts), so the build never
// depends on fetching from Google Fonts.
export const displayFont = localFont({
  src: [
    { path: "./fonts/chakra-petch-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/chakra-petch-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/chakra-petch-latin-700-normal.woff2", weight: "700", style: "normal" }
  ],
  variable: "--font-chakra",
  display: "swap"
});

export const bodyFont = localFont({
  src: [
    { path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-700-normal.woff2", weight: "700", style: "normal" }
  ],
  variable: "--font-plex",
  display: "swap"
});
