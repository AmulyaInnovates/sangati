"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { animate } from "motion";

import { ApprovalCard } from "@/components/approval-card";
import { AreaPicker } from "@/components/area-picker";
import { APPROVAL, AREAS, TOTAL_TOOLS } from "@/data/ledger";

const wait = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

export function Ledger() {
  const [ruleIn, setRuleIn] = useState(false);
  const [typed, setTyped] = useState(0);
  const [pressed, setPressed] = useState(false);
  const [stamped, setStamped] = useState(false);
  const [afterIn, setAfterIn] = useState(false);
  const [problemIn, setProblemIn] = useState(false);
  const [selected, setSelected] = useState<string[]>(AREAS.map((a) => a.id));
  const [pop, setPop] = useState(false);
  const popTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onChange = useCallback((next: string[]) => {
    setSelected(next);
    setPop(true);
    if (popTimer.current) clearTimeout(popTimer.current);
    popTimer.current = setTimeout(() => setPop(false), 260);
  }, []);

  useEffect(() => () => {
    if (popTimer.current) clearTimeout(popTimer.current);
  }, []);

  // The words arrive as if typed: two characters every 17ms, driven by Motion.
  const type = useCallback(
    () =>
      new Promise<void>((res) => {
        const total = APPROVAL.words.length;
        const steps = Math.ceil(total / 2);
        animate(0, total, {
          duration: steps * 0.017,
          ease: "linear",
          onUpdate: (v: number) => setTyped(Math.min(total, 2 * Math.round(v / 2))),
          onComplete: () => {
            setTyped(total);
            res();
          },
        });
      }),
    [],
  );

  const scrollTo = useCallback((sel: string, ms: number, offset = 0) => {
    const el = document.querySelector(sel);
    if (!el) return Promise.resolve();
    const target = el.getBoundingClientRect().top + window.scrollY + offset;
    const from = window.scrollY;
    const t0 = performance.now();
    return new Promise<void>((res) => {
      const frame = (t: number) => {
        const k = Math.min(1, (t - t0) / ms);
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        window.scrollTo(0, from + (target - from) * e);
        if (k < 1) requestAnimationFrame(frame);
        else res();
      };
      requestAnimationFrame(frame);
    });
  }, []);

  const card = useCallback(async () => {
    setRuleIn(true);
    await wait(300);
    await type();
    await wait(420);
    setPressed(true);
    await wait(230);
    setPressed(false);
    await wait(110);
    setStamped(true);
    await wait(700);
    setAfterIn(true);
    await wait(900);
  }, [type]);

  const problem = useCallback(async () => {
    setProblemIn(true);
    await wait(400);
  }, []);

  const tap = useCallback(async (id: string) => {
    setSelected((prev) => prev.filter((x) => x !== id));
    setPop(true);
    await wait(560);
    setPop(false);
  }, []);

  // The demo driver the recorder uses: it presses the page's own state, the
  // same way a person tapping would. Nothing here paints over the page.
  useEffect(() => {
    window.__d = {
      wait,
      scrollTo,
      type,
      card,
      problem,
      tap,
      run: async () => {
        await wait(1400);
        await scrollTo(".lead", 1200, -60);
        await wait(300);
        await card();
        await scrollTo(".problem", 1300, -80);
        await problem();
        await wait(900);
        await scrollTo(".areas", 1200, -70);
        await wait(700);
        await tap("finance");
        await tap("everyday");
        await wait(500);
        await scrollTo(".band", 1300, -120);
        await wait(1400);
        await scrollTo(".steps", 1200, -70);
        await wait(900);
        await scrollTo(".limits", 1100, -70);
        await wait(900);
        await scrollTo(".dev", 1400, -120);
        await wait(1200);
      },
    };
  }, [scrollTo, type, card, problem, tap]);

  const chosen = AREAS.filter((a) => selected.includes(a.id));
  const tools = chosen.reduce((sum, a) => sum + a.tools, 0);
  const pickLine =
    chosen.length === 0
      ? "Nothing chosen yet."
      : chosen.length === AREAS.length
        ? `Six areas, ${TOTAL_TOOLS} tools.`
        : `${chosen.length} of six areas, ${tools} tools: ${chosen.map((a) => a.name).join(", ")}.`;

  return (
    <>
      <p className="lead mt-[2.8rem] mb-[1.1rem] max-w-[22rem] text-base leading-[1.5]">
        When it wants to do something, this is all it asks.
      </p>

      <ApprovalCard
        ruleIn={ruleIn}
        typed={typed}
        pressed={pressed}
        stamped={stamped}
        afterIn={afterIn}
      />

      <section className={problemIn ? "problem in pt-16" : "problem pt-16"}>
        <p className="mt-0 mb-[1.3rem] font-mono text-[.64rem] tracking-[.2em] uppercase text-mut">
          the problem
        </p>
        <p className="m-0 text-[1.5rem] leading-[1.28] font-bold tracking-[-.025em]">
          The invoice is in one app.
        </p>
        <span className="p-rule" aria-hidden="true" />
        <p className="m-0 text-[1.5rem] leading-[1.28] font-bold tracking-[-.025em]">
          The bill is in another.
        </p>
        <span className="p-rule" aria-hidden="true" />
        <p className="m-0 text-[1.5rem] leading-[1.28] font-bold tracking-[-.025em]">
          The due date is in your head.
        </p>
        <p className="mt-8 mb-0 text-[2.1rem] leading-[1.08] font-bold tracking-[-.04em]">
          One book <span className="text-acc">holds all of it.</span>
        </p>
      </section>

      <section className="areas pt-16">
        <p className="mt-0 mb-[1.3rem] font-mono text-[.64rem] tracking-[.2em] uppercase text-mut">
          the six areas
        </p>
        <AreaPicker selected={selected} onChange={onChange} />
        <p className="mt-[1.1rem] mb-0 text-[.9rem] text-mut">
          Tap an area to leave it out.
        </p>
        <p className={pop ? "pick pop" : "pick"}>{pickLine}</p>
      </section>
    </>
  );
}
