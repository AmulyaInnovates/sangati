const STEPS = [
  { n: "01", lead: "Connect it.", rest: "One config block, on your own machine." },
  {
    n: "02",
    lead: "Ask it something.",
    rest: "What is still unpaid, what expires this month. It reads your book.",
  },
  {
    n: "03",
    lead: "Approve the act.",
    rest: "This action, this person, these words. One yes, once.",
  },
];

// Hand-rolled: the approved layout puts the number and the sentence on one
// line, and an accordion would push the sentence under the number.
export function Steps() {
  return (
    <section className="steps pt-16">
      <p className="mt-0 mb-[1.3rem] font-mono text-[.64rem] tracking-[.2em] uppercase text-mut">
        how it works
      </p>
      <ol className="m-0 list-none p-0">
        {STEPS.map((s) => (
          <li
            key={s.n}
            className="grid grid-cols-[3.1rem_1fr] items-start gap-x-2 border-b border-hair py-[1.2rem] first:border-t first:border-hair2"
          >
            <span className="text-[1.9rem] leading-none font-bold tracking-[-.05em] text-acc">
              {s.n}
            </span>
            <p className="m-0 pt-[.15rem] text-[1.02rem] leading-[1.55]">
              <b>{s.lead}</b> {s.rest}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
