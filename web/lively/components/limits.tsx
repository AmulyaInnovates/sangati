const LIMITS = [
  {
    term: "It runs on your machine",
    detail: "One SQLite file, no account with us, nothing uploaded.",
  },
  {
    term: "Outside services need your keys",
    detail: "WhatsApp, email, Google, payments: each names the key it wants.",
  },
  {
    term: "No OCR",
    detail: "A photographed bill is refused with a reason, never guessed at.",
  },
  {
    term: "No money moves",
    detail: "It prepares a payment link. A person taps it.",
  },
];

// Hand-rolled: shadcn has no list primitive, so this is a plain <dl>.
export function Limits() {
  return (
    <section className="limits pt-16">
      <p className="mt-0 mb-[1.3rem] font-mono text-[.64rem] tracking-[.2em] uppercase text-mut">
        what it will not do
      </p>
      <dl className="m-0">
        {LIMITS.map((l) => (
          <div
            key={l.term}
            className="border-b border-hair py-[1.1rem] first:border-t first:border-hair2"
          >
            <dt className="text-[1.04rem] font-bold">{l.term}</dt>
            <dd className="mt-1 mb-0 ml-0 text-[.96rem] leading-[1.55] text-mut">
              {l.detail}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
