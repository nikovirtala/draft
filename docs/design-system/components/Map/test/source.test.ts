import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = new URL("../", import.meta.url);
const files = (rel: string) =>
  readdirSync(new URL(rel, dir)).map((f) => ({
    name: `${rel}${f}`,
    text: readFileSync(new URL(`${rel}${f}`, dir), "utf8"),
  }));
const sources = files("src/").filter((f) => f.name.endsWith(".ts"));
const page = { name: "preview.html", text: readFileSync(new URL("preview.html", dir), "utf8") };

/** Words that are colours in CSS and would be a colour written twice if they appeared in a string. */
const NAMES =
  "white|black|red|green|blue|orange|purple|yellow|gray|grey|cyan|magenta|pink|teal|navy|gold|silver|tan|cream|ivory";

describe("the preview's code writes no colour of its own", () => {
  it("reads every colour from the tokens: no hex, rgb(), hsl() or colour word", () => {
    for (const f of [...sources, page]) {
      // `tokens.ts` parses a colour and so mentions the forms; it writes none.
      const text = f.name.endsWith("tokens.ts")
        ? f.text
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/\/\/.*$/gm, "")
            .replace(/\/\^.*\/i?\.exec/g, "")
        : f.text;
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--[\s\S]*?-->/g, "");
      expect(code.match(/#[0-9a-fA-F]{3,8}\b(?![-\w])/g) ?? [], `${f.name}: a hex colour`).toEqual(
        [],
      );
      if (!f.name.endsWith("tokens.ts")) {
        expect(
          code.match(/\b(rgba?|hsla?|oklch|oklab|color)\(\s*\d/g) ?? [],
          `${f.name}: a colour function`,
        ).toEqual([]);
      }
      expect(
        code.match(new RegExp(`["'\`:]\\s*(${NAMES})\\s*["'\`;]`, "gi")) ?? [],
        `${f.name}: a colour word`,
      ).toEqual([]);
      expect(code.match(/\b0x[0-9a-fA-F]{6}\b/g) ?? [], `${f.name}: a colour number`).toEqual([]);
    }
  });
});
