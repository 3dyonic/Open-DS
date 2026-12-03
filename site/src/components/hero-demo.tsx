"use client";
// The hero demo (Figma Anatomy Playground, page "Prototype: hero questions v2"): pick a question and
// an answer, and the reason, three decisions and a screen follow from it. It walks through the
// answers until the visitor picks something.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { HeroData, Look } from "@/lib/hero";
import { Screen } from "./hero-screens";
import { useOnScreen, useStill, useWide } from "./use-loop";

// Three seconds to read a settled state, after one second of change.
const BEAT = 4000;

interface Wire {
  path: string;
  dot: [number, number];
  hint: [number, number];
}

const delay = (ms: number) => ({ "--delay": `${ms}ms` }) as CSSProperties;

/** Draws every scheme's version in one cell and shows one, so a change never moves the page. */
function Stack({
  looks,
  id,
  children,
}: {
  looks: Look[];
  id: string;
  children: (l: Look) => ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      {looks.map((l) => (
        <div
          key={l.id}
          data-active={l.id === id || undefined}
          inert={l.id !== id}
          className={`col-start-1 row-start-1 min-w-0 ${l.id === id ? "" : "invisible max-lg:hidden"}`}
        >
          {children(l)}
        </div>
      ))}
    </div>
  );
}

function StepNo({ n }: { n: number }) {
  return (
    <span
      aria-hidden
      className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-on-accent"
    >
      {n}
    </span>
  );
}

export function HeroDemo({ data }: { data: HeroData }) {
  const { questions, looks } = data;
  const [at, setAt] = useState({ q: 0, a: 0 });
  const [changed, setChanged] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [held, setHeld] = useState(false);
  const [wires, setWires] = useState<Wire[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const still = useStill();
  const seen = useOnScreen(root);
  const wide = useWide();
  const row = useRef<HTMLDivElement>(null);
  const question = questions[at.q];
  const answer = question.answers[at.a];
  const look = looks.find((l) => l.id === answer.scheme)!;
  const state = `${at.q}-${at.a}`;
  // Phones get no tour: it would change a screen the visitor is not looking at.
  const running = playing && wide && !still && seen && !held;

  const show = useCallback((q: number, a: number) => {
    setChanged(true);
    setAt({ q, a });
  }, []);
  const pick = (q: number, a: number) => {
    setPlaying(false);
    show(q, a);
  };

  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => {
      if (at.a + 1 < questions[at.q].answers.length) show(at.q, at.a + 1);
      else show((at.q + 1) % questions.length, 0);
    }, BEAT);
    return () => clearTimeout(t);
  }, [running, at, questions, show]);

  // Lines run from each decision to the part of the screen it sets; hints sit beside that part.
  const measure = useCallback(() => {
    const el = card.current;
    const screen = el?.querySelector("[data-screen] [data-active]");
    const cascade = el?.querySelector("[data-cascade] [data-active]");
    if (!el || !screen || !cascade) return;
    const base = el.getBoundingClientRect();
    const frame = screen.getBoundingClientRect();
    const right = frame.right - base.left;
    const found = [1, 2, 3].flatMap((n) => {
      const from = cascade.querySelector(`[data-decision="${n}"]`)?.getBoundingClientRect();
      const to = screen.querySelector(`[data-part="${n}"]`)?.getBoundingClientRect();
      if (!from || !to) return [];
      const x0 = from.right - base.left;
      const y0 = from.top - base.top + from.height / 2;
      const lane = x0 + 4 + n * 7;
      const top = to.top - base.top;
      const middle = top + Math.min(to.height / 2, 16);
      // A part at the screen's left is reached from the side; one further in, from above.
      const side = to.left - frame.left < 64;
      const x1 = side ? to.left - base.left - 4 : to.left - base.left + to.width / 2;
      const y1 = side ? middle : top - 3;
      const path = side
        ? `M${x0} ${y0}H${lane}V${y1}H${x1}`
        : `M${x0} ${y0}H${lane}V${top - 8 - n}H${x1}V${y1}`;
      return [{ n, path, x1, y1, y: middle }];
    });
    // Hints keep the order of the parts they explain and never overlap.
    const tops: Record<number, number> = {};
    let floor = 0;
    for (const w of [...found].sort((a, b) => a.y - b.y)) {
      tops[w.n] = Math.max(w.y, floor);
      floor = tops[w.n] + 64;
    }
    setWires(
      found.map((w) => ({ path: w.path, dot: [w.x1, w.y1], hint: [right + 16, tops[w.n]] })),
    );
  }, []);

  // In the swipeable row the chosen question comes to the front; the page itself does not move.
  useEffect(() => {
    const list = row.current;
    const chosen = list?.children[at.q] as HTMLElement | undefined;
    if (list && chosen && list.scrollWidth > list.clientWidth)
      list.scrollTo({ left: chosen.offsetLeft - 20, behavior: still ? "auto" : "smooth" });
  }, [at.q, still]);

  useLayoutEffect(measure, [measure, state]);
  useEffect(() => {
    const watch = new ResizeObserver(measure);
    if (card.current) watch.observe(card.current);
    void document.fonts?.ready.then(measure);
    return () => watch.disconnect();
  }, [measure]);

  const motion = changed ? "step-in" : "";

  return (
    <div
      ref={root}
      className="flex w-full flex-col gap-3"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div
        ref={row}
        role="group"
        aria-label="Question"
        className="relative gap-1 max-md:-mx-5 max-md:flex max-md:overflow-x-auto max-md:px-5 max-md:py-1 max-md:[scrollbar-width:none] md:grid md:grid-cols-2 md:rounded-[8px] md:bg-tag md:p-1 xl:grid-cols-4"
      >
        {questions.map((x, i) => (
          <button
            key={x.question}
            type="button"
            aria-pressed={i === at.q}
            onClick={() => pick(i, 0)}
            className={`flex min-h-[44px] items-center justify-center gap-[10px] rounded-[6px] px-3 text-[14px] leading-[1.25] max-md:shrink-0 max-md:whitespace-nowrap md:min-h-[48px] md:text-[15px] ${
              i === at.q
                ? "bg-white font-semibold text-ink shadow-sm"
                : "text-muted hover:text-ink max-md:bg-tag"
            }`}
          >
            <span className={`font-mono text-[12px] ${i === at.q ? "text-accent-text" : ""}`}>
              {i + 1}
            </span>
            {x.question}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label={question.question}
          className={`gap-2 md:flex md:flex-wrap ${question.answers.length === 4 ? "grid w-full grid-cols-2 md:w-auto" : "flex flex-wrap"}`}
        >
          {question.answers.map((x, i) => (
            <button
              key={x.label}
              type="button"
              aria-pressed={i === at.a}
              onClick={() => pick(at.q, i)}
              className={`flex min-h-[44px] items-center gap-2 rounded-[8px] border px-3 py-1 text-left text-[13px] leading-[1.2] md:min-h-[40px] md:rounded-full md:px-4 md:text-[15px] ${
                i === at.a
                  ? "border-muted bg-white font-semibold text-ink"
                  : "border-line text-muted hover:text-ink"
              }`}
            >
              <span
                aria-hidden
                className={`size-[8px] shrink-0 rounded-full ${i === at.a ? "bg-accent" : "bg-line"}`}
              />
              {x.label}
            </button>
          ))}
        </div>
        {!still && wide && (
          <button
            type="button"
            onClick={() => {
              setPlaying((on) => !on);
              setHeld(false);
            }}
            className="ml-auto font-mono text-[12px] text-muted underline hover:text-ink"
          >
            {playing ? "Pause the demo" : "Play the demo"}
          </button>
        )}
      </div>

      <div
        ref={card}
        className="relative grid grid-cols-[minmax(0,1fr)] gap-3 md:rounded-[10px] md:border md:border-line md:bg-white md:p-4 lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-8 lg:p-8 min-[1400px]:!pr-[240px]"
      >
        {/* Below the wide layout the screen comes first, so a tapped answer changes what is in view. */}
        <div className="flex min-w-0 flex-col gap-[6px] max-lg:order-2">
          <div
            key={`because-${state}`}
            className={`flex flex-col gap-1 rounded-[6px] border border-line bg-white p-3 lg:min-h-[104px] ${changed ? "mark-out" : ""}`}
          >
            <p className="font-mono text-[11px] uppercase tracking-[0.4px] text-muted">Because</p>
            <p className="text-[15px] font-semibold leading-[1.35]">{answer.because}</p>
            <p className="font-mono text-[11px] text-muted [overflow-wrap:anywhere]">
              {answer.source}
            </p>
          </div>
          <div data-cascade>
            <Stack looks={looks} id={look.id}>
              {(l) => (
                <ol key={l.id === look.id ? state : l.id} className="flex flex-col gap-[6px]">
                  {l.decisions.map((x, i) => (
                    <li
                      key={x.title}
                      data-decision={i + 1}
                      className={`flex flex-col gap-1 rounded-[6px] border border-line bg-white p-[10px] ${motion}`}
                      style={delay(150 * (i + 1))}
                    >
                      <p className="flex items-center gap-2 text-[14px] font-semibold">
                        <StepNo n={i + 1} />
                        {x.title}
                      </p>
                      <p className="text-[13px] leading-[1.35] text-body max-lg:hidden">{x.why}</p>
                      {/* Below the wide layout each decision carries its own hint. */}
                      <p className="text-[13px] leading-[1.35] text-body lg:hidden">{x.hint}</p>
                      <p className="rounded-[3px] bg-tag px-2 py-1 text-[11px] leading-[1.5] text-muted">
                        <code className="block font-mono text-body [overflow-wrap:anywhere]">
                          {x.value}
                        </code>
                        <span className="max-lg:hidden">{x.use}</span>
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Stack>
          </div>
        </div>

        <div data-screen className="min-w-0 max-lg:order-1 md:rounded-[8px] md:bg-paper md:p-3">
          <Stack looks={looks} id={look.id}>
            {(l) => (
              <div key={l.id === look.id ? state : l.id} className="flex flex-col gap-3">
                <div className={motion} style={delay(550)}>
                  <Screen look={l} />
                </div>
                {/* Narrower screens list the hints here; wide ones pin them beside the screen. */}
                <ol
                  className={`flex flex-col gap-2 max-lg:hidden min-[1400px]:hidden ${motion}`}
                  style={delay(700)}
                >
                  {l.decisions.map((x, i) => (
                    <li
                      key={x.hint}
                      className="flex items-start gap-2 rounded-[4px] border border-line bg-white px-2 py-1 text-[13px]"
                    >
                      <StepNo n={i + 1} />
                      {x.hint}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Stack>
        </div>

        <svg
          key={`wires-${state}`}
          aria-hidden
          className={`pointer-events-none absolute inset-0 hidden size-full overflow-visible lg:block ${motion}`}
          style={delay(600)}
        >
          {wires.map((w) => (
            <g key={w.path}>
              <path d={w.path} fill="none" className="stroke-line" />
              <circle cx={w.dot[0]} cy={w.dot[1]} r="3.5" className="fill-accent" />
            </g>
          ))}
        </svg>
        <ol
          key={`pins-${state}`}
          className={`hidden min-[1400px]:block ${motion}`}
          style={delay(700)}
        >
          {wires.length === 3 &&
            look.decisions.map((x, i) => (
              <li
                key={x.hint}
                className="absolute flex w-[208px] items-start gap-[6px] rounded-[4px] border border-line bg-white px-[7px] py-[6px] text-[11px] leading-[1.35]"
                style={{ left: wires[i].hint[0], top: wires[i].hint[1] - 14 }}
              >
                <StepNo n={i + 1} />
                {x.hint}
              </li>
            ))}
        </ol>
      </div>
    </div>
  );
}
