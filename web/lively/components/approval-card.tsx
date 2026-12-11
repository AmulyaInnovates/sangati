"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { motion, useAnimate } from "motion/react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { APPROVAL } from "@/data/ledger";

type Props = {
  ruleIn: boolean;
  typed: number;
  pressed: boolean;
  stamped: boolean;
  afterIn: boolean;
};

const INK = "#141210";
const PAPER = "#F2EDE3";
const ACC = "#FF3B00";

export function ApprovalCard({ ruleIn, typed, pressed, stamped, afterIn }: Props) {
  const [scope, animate] = useAnimate();
  const measureRef = useRef<HTMLSpanElement>(null);
  const [minHeight, setMinHeight] = useState<number | undefined>(undefined);

  // Reserve the height of the full sentence so the card does not grow as the
  // words arrive. Measured, not guessed, and re-measured once fonts are ready.
  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      const el = measureRef.current;
      if (el && live) setMinHeight(Math.ceil(el.getBoundingClientRect().height));
    };
    measure();
    document.fonts.ready.then(measure);
    return () => {
      live = false;
    };
  }, []);

  // The yes lands: Motion drives the press on the real button node.
  useLayoutEffect(() => {
    if (!scope.current) return;
    animate(
      ".yes",
      {
        scale: pressed ? 0.955 : 1,
        backgroundColor: pressed ? INK : ACC,
        color: pressed ? PAPER : INK,
      },
      { duration: 0.16, ease: "easeOut" },
    );
  }, [pressed, animate, scope]);

  const full = APPROVAL.words;
  const shown = full.slice(0, typed);
  const typing = typed < full.length;

  return (
    <>
      <div className={ruleIn ? "card-rule in" : "card-rule"} aria-hidden="true" />
      <div ref={scope}>
        <Card className="card relative flex-none gap-0 overflow-visible rounded-none border-0 bg-paper p-0 text-[17px] shadow-none ring-0">
          <div className="card-top">
            <span>waiting for your yes</span>
            <span>{APPROVAL.id}</span>
          </div>

          <p
            className="relative mt-4 mb-[.9rem] text-[1.02rem] leading-[1.6]"
            style={minHeight ? { minHeight } : undefined}
          >
            <span
              ref={measureRef}
              aria-hidden="true"
              className="invisible absolute inset-x-0 top-0"
            >
              {full}
            </span>
            <span>{shown}</span>
            {typing ? <span className="caret" aria-hidden="true" /> : null}
          </p>

          <p className="m-0 text-[.86rem] text-mut">
            {APPROVAL.action} · <span className="whitespace-nowrap">{APPROVAL.to}</span>
          </p>
          <p className="mt-[.35rem] mb-[1.15rem] font-mono text-[.58rem] tracking-[.09em] uppercase text-mut">
            {APPROVAL.bound}
          </p>

          <div className="card-act">
            <Button className="yes h-auto gap-0 rounded-none border-0 bg-acc px-[1.1rem] py-[.72rem] text-[.98rem] leading-normal font-bold text-ink">
              yes, send it
            </Button>
            <Button
              variant="outline"
              className="no h-auto gap-0 rounded-none border border-hair2 bg-transparent px-[.95rem] py-[.72rem] text-[.98rem] leading-normal font-normal text-ink"
            >
              no
            </Button>
          </div>

          <motion.span
            aria-hidden="true"
            className="stamp"
            initial={{ opacity: 0, rotate: -16, scale: 2.6 }}
            animate={
              stamped
                ? {
                    opacity: [0, 1, 1, 1],
                    rotate: [-16, -7.5, -9.6, -8.6],
                    scale: [2.6, 0.93, 1.04, 1],
                  }
                : { opacity: 0, rotate: -16, scale: 2.6 }
            }
            transition={
              stamped
                ? {
                    duration: 0.66,
                    times: [0, 0.58, 0.78, 1],
                    ease: [0.2, 1.5, 0.35, 1] as [number, number, number, number],
                  }
                : { duration: 0 }
            }
          >
            APPROVED
          </motion.span>
        </Card>
      </div>

      <div className={afterIn ? "after in" : "after"}>
        <p className="rec">
          <b>EXECUTED</b>
          <span>{APPROVAL.executed}</span>
        </p>
        <p className="rec off">
          <b>REFUSED</b>
          <span>{APPROVAL.refused}</span>
        </p>
      </div>
    </>
  );
}
