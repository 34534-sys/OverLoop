import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { th } from "@/lib/i18n/th";
import { en } from "@/lib/i18n/en";

const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");

test("the brand is Over-Loop in titles and the installed-app name", () => {
  const layout = src("app/layout.tsx");
  expect(layout).toContain('default: t("meta.title")');
  expect(th.meta.title).toMatch(/^Over-Loop /);
  expect(en.meta.title).toMatch(/^Over-Loop /);
  expect(layout).toContain('template: "%s | Over-Loop"');
  expect(layout).toContain('applicationName: "Over-Loop"');
  expect(src("app/manifest.ts")).toContain('short_name: "Over-Loop"');
});

test("no page or component still says Overloop", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(f)) files.push(p);
    }
  };
  for (const d of ["app", "components", "lib"]) walk(join(__dirname, "..", d));
  expect(files.filter((f) => readFileSync(f, "utf8").includes("Overloop"))).toEqual([]);
});
