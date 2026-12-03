"use client";
// One screen for each scheme, the one its main task calls for: a table, an article, a form step, a
// launch page and an account page. Content comes from the scheme's samples and the look from its
// tokens. A Part marks what a decision sets (1 spacing, 2 corners, 3 body text), so the demo can pin
// its lines and hints. These are pictures of a product: their controls stay out of the tab order.
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@open-ds/ui";
import type { ReactNode } from "react";
import type { Look } from "@/lib/hero";

const LINE = "border border-[var(--color-border-default)]";
const BOX = `rounded-[var(--radius-surface)] ${LINE} bg-[var(--color-surface-default)]`;
const FIELD = `flex h-[var(--size-control-default)] items-center rounded-[var(--radius-control)] ${LINE} px-3`;
const SUNKEN = "bg-[var(--color-surface-sunken)]";
const QUIET = "text-[var(--color-text-secondary)]";
const HEADING =
  "[font-family:var(--type-heading-font-family)] [font-weight:var(--type-heading-font-weight)] leading-[1.15]";
const CHOSEN = "outline outline-2 outline-[var(--color-action-primary)]";

/** A part of a screen that one of the three decisions sets. */
function Part({
  n,
  children,
  className = "",
}: {
  n: 1 | 2 | 3;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-part={n} className={`relative ${className}`}>
      {children}
      {/* Narrow screens have no connector lines: the part carries the decision's number. */}
      <span
        aria-hidden
        className="absolute -top-2 -left-2 z-10 flex size-[16px] items-center justify-center rounded-full bg-accent font-sans text-[10px] font-semibold text-on-accent lg:hidden"
      >
        {n}
      </span>
    </div>
  );
}

function Actions({ primary, secondary }: { primary: string; secondary: string }) {
  return (
    <div className="flex flex-wrap gap-3">
      <Part n={2}>
        <Button tabIndex={-1}>{primary}</Button>
      </Part>
      <Button tabIndex={-1} variant="secondary">
        {secondary}
      </Button>
    </div>
  );
}

function Status({ look, label }: { look: Look; label: string }) {
  const tone = look.sample.statuses.find((s) => s.label === label)?.meaning ?? "neutral";
  return <Badge tone={tone}>{label}</Badge>;
}

// The table's columns a phone leaves out: the asset and the time it was detected.
const WIDE_ONLY = [1, 2];

function Records({ look }: { look: Look }) {
  const s = look.sample;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`${HEADING} text-[20px]`}>{s.screen}</p>
        <span className={`${FIELD} ${QUIET} w-[200px] max-md:hidden`}>{s.search.placeholder}</span>
      </div>
      <dl className="grid grid-cols-2 gap-2 max-md:hidden sm:grid-cols-4">
        {s.metrics.slice(0, 4).map((m) => (
          <div key={m.label} className={`rounded-[var(--radius-surface)] px-3 py-2 ${SUNKEN}`}>
            <dt className={`text-[11px] font-semibold ${QUIET}`}>{m.label}</dt>
            <dd className="text-[19px] [font-family:var(--type-data-font-family)]">{m.value}</dd>
          </div>
        ))}
      </dl>
      {/* A phone shows only the columns that fit, so nothing needs to clip the marks. */}
      <div className="-mt-2 max-w-full overflow-x-auto pt-2 pl-2 max-md:overflow-visible max-md:[&>div]:overflow-visible">
        <Table className="whitespace-nowrap text-[12px] max-md:[&_td]:px-1 max-md:[&_th]:px-1">
          <TableHeader>
            <TableRow>
              {s.table.columns.map((c, i) => (
                <TableHead key={c.label} className={WIDE_ONLY.includes(i) ? "max-md:hidden" : ""}>
                  {i ? c.label : <Part n={3}>{c.label}</Part>}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.table.rows.slice(0, 7).map((r, ri) => (
              <TableRow key={r.cells[0]} className={ri > 4 ? "max-md:hidden" : ""}>
                {r.cells.map((c, i) => (
                  <TableCell key={i} className={WIDE_ONLY.includes(i) ? "max-md:hidden" : ""}>
                    {ri === 0 && i === 0 ? <Part n={1}>{c}</Part> : c}
                  </TableCell>
                ))}
                <TableCell>
                  <Status look={look} label={r.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-col gap-1 max-md:hidden">
        <span className="text-[13px] font-semibold">{s.field.label}</span>
        <span className={`${FIELD} w-[260px] max-w-full`}>{s.field.value}</span>
        <span className={`text-[12px] ${QUIET}`}>{s.field.hint}</span>
      </div>
      <Actions {...s.actions} />
    </>
  );
}

function Article({ look }: { look: Look }) {
  const s = look.sample;
  const section = s.card.description.split(" · ")[0];
  return (
    <>
      <p className={`text-[13px] ${QUIET}`}>
        {section} › {s.card.title}
      </p>
      <Part n={3} className="self-start">
        <p className={`${HEADING} text-[26px] md:text-[34px]`}>{s.card.title}</p>
      </Part>
      <p className={`flex flex-wrap items-center gap-3 text-[15px] ${QUIET}`}>
        <span aria-hidden className={`size-7 rounded-full ${SUNKEN}`} />
        {s.card.description}
        <Status look={look} label={s.card.status} />
      </p>
      <Part n={1}>
        <span
          aria-hidden
          className={`block h-[110px] rounded-[var(--radius-surface)] md:h-[150px] ${SUNKEN}`}
        />
      </Part>
      <span aria-hidden className="flex flex-col gap-3">
        {["w-full", "w-[96%]", "w-[99%]", "w-[60%]"].map((w) => (
          <span key={w} className={`h-[10px] rounded-full ${SUNKEN} ${w}`} />
        ))}
      </span>
      <div className="flex flex-col gap-1 border-t border-[var(--color-border-default)] pt-3 text-[15px] max-md:hidden">
        <p className="font-semibold">{s.conversation.title}</p>
        {s.conversation.messages.slice(0, 2).map((m) => (
          <p key={m.text} className={QUIET}>
            {m.author}: {m.text}
          </p>
        ))}
      </div>
      <Actions {...s.actions} />
    </>
  );
}

function FormStep({ look }: { look: Look }) {
  const s = look.sample;
  const [done, of] = s.metrics[0].value.split(" of ").map(Number);
  return (
    <>
      <Part n={3} className="self-start">
        <p className={`${HEADING} text-[24px]`}>{s.screen}</p>
      </Part>
      <div className="flex flex-col gap-2 text-[15px]">
        <p className="max-md:hidden">
          {s.metrics[0].label} {s.metrics[0].value}
        </p>
        <span aria-hidden className={`h-[10px] overflow-hidden rounded-full ${SUNKEN}`}>
          <span
            className="block h-full bg-[var(--color-action-primary)]"
            style={{ width: `${(100 * done) / of}%` }}
          />
        </span>
      </div>
      <div>
        <p className={`${HEADING} text-[20px]`}>{s.card.title}</p>
        <p className="text-[15px] max-md:hidden">{s.card.description}</p>
      </div>
      <div className="flex flex-col gap-2 border-l-4 border-[var(--color-action-danger)] pl-4 max-md:hidden">
        <span className="font-semibold">{s.field.label}</span>
        <span className="text-[15px] font-semibold">{s.field.error}</span>
        <span
          className={`${FIELD} w-[260px] max-w-full !border-2 !border-[var(--color-action-danger)]`}
        >
          {s.field.invalid}
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <span className="font-semibold">{s.select.label}</span>
        {s.select.options.map((o, i) => {
          const on = o === s.select.value;
          const choice = (
            <span className={`${FIELD} gap-3 ${on ? CHOSEN : ""}`}>
              <span
                aria-hidden
                className={`size-5 rounded-full border-2 ${on ? "border-[6px] border-[var(--color-action-primary)]" : "border-current"}`}
              />
              {o}
            </span>
          );
          return i ? (
            <div key={o} className="flex flex-col">
              {choice}
            </div>
          ) : (
            <Part key={o} n={1} className="flex flex-col">
              {choice}
            </Part>
          );
        })}
      </div>
      <Actions {...s.actions} />
    </>
  );
}

function Launch({ look }: { look: Look }) {
  const s = look.sample;
  return (
    <>
      <div className={`flex flex-col gap-3 rounded-[var(--radius-surface)] p-6 ${SUNKEN}`}>
        <Part n={3} className="self-start">
          <p className="max-w-[360px] text-[34px] font-extrabold md:text-[52px] leading-[0.98] [font-family:var(--type-display-font-family)]">
            {s.screen}
          </p>
        </Part>
        <p className="text-[16px] font-semibold">
          {s.metrics
            .slice(0, 2)
            .map((m) => `${m.label}: ${m.value}`)
            .join(" · ")}
        </p>
      </div>
      <Part n={1}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {s.table.rows.slice(0, 3).map((r) => (
            <div
              key={r.cells[0]}
              className={`flex flex-col items-start gap-2 p-3 last:max-md:hidden ${BOX}`}
            >
              <span
                aria-hidden
                className={`h-[90px] w-full rounded-[var(--radius-surface)] ${SUNKEN}`}
              />
              <span className="text-[14px] font-semibold leading-[1.25]">{r.cells[0]}</span>
              <span className={`text-[12px] ${QUIET}`}>
                {r.cells[1]} · {r.cells[2]} left
              </span>
              <Status look={look} label={r.status} />
            </div>
          ))}
        </div>
      </Part>
      <div className="flex flex-wrap items-center gap-2 max-md:hidden">
        <span className="font-semibold">{s.select.label}</span>
        {s.select.options.map((o) => (
          <span
            key={o}
            className={`flex size-11 items-center justify-center rounded-full border border-current text-[14px] font-semibold ${o === s.select.value ? "bg-[var(--color-text-primary)] text-[var(--color-surface-default)]" : ""}`}
          >
            {o}
          </span>
        ))}
      </div>
      <Actions {...s.actions} />
    </>
  );
}

function Account({ look }: { look: Look }) {
  const s = look.sample;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Part n={3}>
          <p className={`${HEADING} text-[24px]`}>{s.screen}</p>
        </Part>
        <span className={`flex gap-1 rounded-[var(--radius-control)] p-1 max-md:hidden ${SUNKEN}`}>
          {s.tabs.map((t, i) => (
            <span
              key={t.label}
              className={`rounded-[var(--radius-control)] px-3 py-1 text-[13px] ${i ? "" : "bg-[var(--color-surface-default)] font-semibold"}`}
            >
              {t.label}
            </span>
          ))}
        </span>
      </div>
      <Part n={1}>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          {s.choices.map((c, i) => (
            <div key={c.label} className={`flex flex-col gap-1 p-4 ${BOX} ${i ? "" : CHOSEN}`}>
              <span className="font-semibold">{c.label}</span>
              <span className={`text-[14px] ${QUIET}`}>{c.description}</span>
            </div>
          ))}
        </div>
      </Part>
      <div className="flex flex-col gap-1 max-md:hidden">
        <span className="text-[14px] font-semibold">{s.field.label}</span>
        <span className={FIELD}>{s.field.value}</span>
        <span className={`text-[12px] ${QUIET}`}>{s.field.hint}</span>
      </div>
      <div className="rounded-[var(--radius-surface)] border-l-4 border-[var(--color-action-danger)] bg-[var(--color-surface-sunken)] p-3">
        <p className="font-semibold">{s.messages.error.title}</p>
        <p className="text-[14px]">{s.messages.error.description}</p>
      </div>
      <ul className="flex flex-col max-md:hidden">
        {s.table.rows.slice(1, 3).map((r) => (
          <li
            key={r.cells[0]}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border-default)] py-2 text-[14px]"
          >
            {r.cells[0]} · {r.cells[2]} per month
            <Status look={look} label={r.status} />
          </li>
        ))}
      </ul>
      <Actions primary={s.card.primary} secondary={s.card.secondary} />
    </>
  );
}

const SCREENS: Record<string, (p: { look: Look }) => ReactNode> = {
  "dense-data": Records,
  "content-first": Article,
  "accessible-first": FormStep,
  "brand-expressive": Launch,
  "multi-brand": Account,
};

export function Screen({ look }: { look: Look }) {
  const Body = SCREENS[look.id];
  return (
    <div
      data-scheme={look.id}
      data-brand={look.brand ?? undefined}
      className={`flex min-w-0 flex-col gap-3 p-4 md:gap-4 md:p-5 ${BOX} text-[length:var(--type-body-font-size)] text-[var(--color-text-primary)] [font-family:var(--type-body-font-family)]`}
    >
      <Body look={look} />
    </div>
  );
}
