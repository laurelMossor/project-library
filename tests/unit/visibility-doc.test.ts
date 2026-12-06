import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

describe("VISIBILITY_RULES.md lists every visibility.ts export", () => {
  test("section 2 names each export", () => {
    const source = readFileSync("src/lib/utils/server/visibility.ts", "utf8");
    const doc = readFileSync("docs/VISIBILITY_RULES.md", "utf8");
    const section = doc.split("## 2.")[1]?.split("## 3.")[0] ?? "";
    const names = [...source.matchAll(/^export (?:async )?(?:function|const|type) (\w+)/gm)].map((match) => match[1]);
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      expect(section, name).toContain("`" + name);
    }
  });
});
