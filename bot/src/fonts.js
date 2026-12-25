// The brand fonts travel with the Worker and are embedded in each design. Loading them
// from the web instead can lose the race with the screenshot, which leaves text invisible.
import cairoArabic from "@fontsource-variable/cairo/files/cairo-arabic-wght-normal.woff2";
import cairoLatin from "@fontsource-variable/cairo/files/cairo-latin-wght-normal.woff2";
import bodoni from "@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-wght-normal.woff2";
import bodoniItalic from "@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-wght-italic.woff2";
import jost from "@fontsource-variable/jost/files/jost-latin-wght-normal.woff2";

const ARABIC = "U+0600-06FF,U+0750-077F,U+0870-08FF,U+200C-200E,U+FB50-FDFF,U+FE70-FEFC";

const face = (family, weights, data, extra = "") =>
  `@font-face{font-family:"${family}";font-weight:${weights};${extra}` +
  `src:url(data:font/woff2;base64,${Buffer.from(data).toString("base64")}) format("woff2")}`;

export const FONT_CSS = [
  face("Cairo", "200 1000", cairoLatin),
  face("Cairo", "200 1000", cairoArabic, `unicode-range:${ARABIC};`),
  face("Bodoni Moda", "400 900", bodoni),
  face("Bodoni Moda", "400 900", bodoniItalic, "font-style:italic;"),
  face("Jost", "100 900", jost),
].join("\n");
