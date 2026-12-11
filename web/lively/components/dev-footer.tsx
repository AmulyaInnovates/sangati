import { SiteLogo } from "@/components/site-logo";
import { RULE_COUNT, TOTAL_TOOLS } from "@/data/ledger";

export function DevFooter() {
  return (
    <footer className="dev mt-[4.2rem] bg-ink px-[1.3rem] pt-[2.1rem] pb-[2.3rem] text-paper">
      <h2 className="m-0 font-mono text-[.64rem] font-normal tracking-[.2em] uppercase opacity-70">
        For the person connecting it
      </h2>
      <p className="mt-[.85rem] mb-0 text-[.94rem] leading-[1.7]">
        <b>{TOTAL_TOOLS} tools</b> across six MCP servers · <b>{RULE_COUNT} rules</b> · one
        SQLite file · Node 22.13 or newer
        <br />
        Every tool is R (read), D (draft) or A (act, needs one yes).
      </p>
      <div className="mt-[1.6rem]">
        <span className="logo logo-stacked block" role="img" aria-label="Sangati">
          <SiteLogo variant="stacked" />
        </span>
      </div>
    </footer>
  );
}
