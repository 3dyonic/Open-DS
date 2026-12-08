import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as UI from "../src/index";
import { Calendar } from "../src/components/calendar";
import { grammar } from "../../cli/src/schemes.mjs";

const here = join(import.meta.dirname, "..");
const files: string[] = readdirSync(join(here, "src", "components")).filter((f: string) => f.endsWith(".tsx"));
// A deprecated key (replaced_by) stays only so old code keeps working; no component reads it.
type Key = { id: string; replaced_by?: string; created_by?: object };
// The CSS name drops a base (@): button/primary/background/@ is --button-primary-background.
const cssName = (k: Key) =>
  `--${k.id
    .split("/")
    .filter((p) => p !== "@")
    .join("-")}`;
const live: Key[] = grammar().component_keys.filter((k: Key) => !k.replaced_by);
const keys = live.map(cssName);
// A key an answer creates ships only in the schemes that give that answer.
const created = new Set(live.filter((k) => k.created_by).map(cssName));

test("every component file explains itself to people and agents", () => {
  for (const f of files) {
    const src = readFileSync(join(here, "src", "components", f), "utf8");
    assert.match(src, /^\/\*\*\n \* .+\n/, `${f} needs a doc comment`);
    assert.match(
      src,
      /Reads (only component keys|the label text role|the shadcn variables)/,
      `${f} must say which keys it reads`,
    );
  }
});

test("components use tokens, never raw colors or palette classes", () => {
  for (const f of files) {
    const src = readFileSync(join(here, "src", "components", f), "utf8");
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(|oklch\(/, `${f} has a raw color`);
    assert.doesNotMatch(
      src,
      /\b(bg|text|border)-(red|blue|gray|slate|zinc|neutral|green|amber)-\d/,
      `${f} has a palette class`,
    );
  }
});

test("every variable a component reads exists in the token output", () => {
  const output = (scheme: string) =>
    ["tokens.css", "theme.css", "shadcn.css"]
      .map((f) => readFileSync(join(here, "..", "tokens", "dist", scheme, f), "utf8"))
      .join("\n");
  const dense = output("dense-data");
  // A key an answer creates can be missing from dense-data, so it is looked up in every scheme.
  const every = readdirSync(join(here, "..", "tokens", "dist"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => output(e.name))
    .join("\n");
  // Variables that libraries set at run time, or that a component sets itself, are not tokens.
  const runtime = /^--(radix-|anchor-|available-|spacing$|gap$|sidebar-width)/;
  for (const f of files) {
    const src = readFileSync(join(here, "src", "components", f), "utf8");
    for (const [, name] of src.matchAll(/var\((--[a-z0-9-]+)/g)) {
      if (runtime.test(name) || src.includes(`"${name}"`)) continue;
      const css = created.has(name) ? every : dense;
      assert.ok(css.includes(`${name}:`), `${f} reads ${name}, which no scheme defines`);
    }
  }
});

test("the components together read most of the component API", () => {
  const all = files.map((f) => readFileSync(join(here, "src", "components", f), "utf8")).join("\n");
  const unused = keys.filter((k: string) => !all.includes(`var(${k})`));
  assert.ok(unused.length <= 2, `component keys no component reads: ${unused.join(", ")}`);
});

test("components render", () => {
  const html = renderToStaticMarkup(
    <div>
      <UI.Button>Save</UI.Button>
      <UI.Button variant="secondary" size="compact">
        Export
      </UI.Button>
      <UI.Button variant="ghost">More</UI.Button>
      <UI.Label htmlFor="e">Email</UI.Label>
      <UI.Input id="e" placeholder="name@example.com" />
      <UI.Checkbox defaultChecked />
      <UI.Switch defaultChecked />
      <UI.Badge tone="success">Paid</UI.Badge>
      <UI.Card>
        <UI.CardHeader>
          <UI.CardTitle>Orders</UI.CardTitle>
          <UI.CardDescription>12 need review</UI.CardDescription>
        </UI.CardHeader>
      </UI.Card>
      <UI.Table>
        <UI.TableHeader>
          <UI.TableRow>
            <UI.TableHead>Order</UI.TableHead>
          </UI.TableRow>
        </UI.TableHeader>
        <UI.TableBody>
          <UI.TableRow data-state="selected">
            <UI.TableCell numeric>1,240.00</UI.TableCell>
          </UI.TableRow>
        </UI.TableBody>
      </UI.Table>
      <UI.Tabs defaultValue="a">
        <UI.TabsList>
          <UI.TabsTrigger value="a">All</UI.TabsTrigger>
        </UI.TabsList>
        <UI.TabsContent value="a">Rows</UI.TabsContent>
      </UI.Tabs>
      <UI.Toast tone="success" title="12 orders exported." />
    </div>,
  );
  for (const text of ["Save", "Export", "Paid", "Orders", "1,240.00", "12 orders exported."])
    assert.ok(html.includes(text));
  assert.match(html, /var\(--button-primary-background\)/);
  assert.match(html, /role="status"/);
});

test("built registry items import the cn helper through the @/ alias", () => {
  const item = JSON.parse(readFileSync(join(here, "r", "button.json"), "utf8"));
  assert.match(item.files[0].content, /from "@\/lib\/utils"/);
});

test("the registry lists every component, the helper and a theme per scheme and brand", () => {
  const reg = JSON.parse(readFileSync(join(here, "registry.json"), "utf8"));
  const names = reg.items.map((i: { name: string }) => i.name);
  for (const f of files) assert.ok(names.includes(f.replace(".tsx", "")));
  for (const s of ["accessible-first", "brand-expressive", "content-first", "dense-data", "multi-brand"])
    assert.ok(names.includes(`theme-${s}`));
  assert.ok(names.includes("theme-multi-brand-birch") && names.includes("theme-multi-brand-coral"));
  const theme = reg.items.find((i: { name: string }) => i.name === "theme-dense-data");
  assert.ok(theme.cssVars.light.primary && theme.cssVars.dark.primary);
  assert.notEqual(theme.cssVars.light.background, theme.cssVars.dark.background);
});

test("a disabled Button stays focusable and announced, and its click is blocked (OD-185)", () => {
  const html = renderToStaticMarkup(<UI.Button disabled>Save</UI.Button>);
  assert.match(html, /aria-disabled="true"/);
  assert.doesNotMatch(html, /\sdisabled=""/, "no HTML disabled attribute, so it stays in the tab order");
  let clicked = false;
  const el = UI.Button({ disabled: true, onClick: () => (clicked = true), children: "Save" }) as React.ReactElement<{
    onClick: (e: { preventDefault(): void; stopPropagation(): void }) => void;
  }>;
  el.props.onClick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(clicked, false);
  assert.match(renderToStaticMarkup(<UI.Button size="large">Join</UI.Button>), /var\(--button-large-height\)/);
});

test("a Button stays marked disabled when a parent passes an empty aria-disabled", () => {
  const html = renderToStaticMarkup(
    <UI.Button disabled aria-disabled={undefined}>
      Save
    </UI.Button>,
  );
  assert.match(html, /aria-disabled="true"/);
});

test("a disabled day is announced as disabled and wears the calendar's colors", () => {
  const month = new Date(2026, 11, 1);
  const disabled = { before: new Date(2026, 11, 10) };
  const day = (html: string, date: string) =>
    html.match(new RegExp(`data-day="${date}"[^>]*>(?:(?!</td>).)*?(<button[^>]*>)`))![1];
  // Button's own fill for a disabled button must not reach a day.
  const buttonFill = /aria-disabled:bg-\[var\(--button-disabled-background\)\]/;

  const one = renderToStaticMarkup(<Calendar mode="single" month={month} disabled={disabled} />);
  assert.match(day(one, "2026-12-02"), /aria-disabled="true"/);
  assert.match(day(one, "2026-12-02"), /aria-disabled:text-\[color:var\(--calendar-day-disabled-label\)\]/);
  assert.doesNotMatch(day(one, "2026-12-02"), buttonFill);
  assert.doesNotMatch(day(one, "2026-12-15"), /aria-disabled="true"/);
  // No day reaches past its own box, so a click beside a disabled day cannot pick its neighbor.
  for (const date of ["2026-12-02", "2026-12-15"]) assert.match(day(one, date), /after:hidden/);

  // A picked day keeps its fill, and no hover can paint over it.
  const picked = renderToStaticMarkup(
    <Calendar mode="multiple" month={month} disabled={disabled} selected={[new Date(2026, 11, 3)]} />,
  );
  assert.match(day(picked, "2026-12-03"), /aria-disabled="true"/);
  assert.match(day(picked, "2026-12-03"), /data-selected-single="true"/);
  assert.match(day(picked, "2026-12-03"), /pointer-events-none/);
  assert.doesNotMatch(day(picked, "2026-12-03"), /aria-disabled:bg-transparent/);
});
