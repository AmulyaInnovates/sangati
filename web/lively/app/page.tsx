import { Band } from "@/components/band";
import { DevFooter } from "@/components/dev-footer";
import { Hero } from "@/components/hero";
import { Ledger } from "@/components/ledger";
import { Limits } from "@/components/limits";
import { SiteLogo } from "@/components/site-logo";
import { Steps } from "@/components/steps";

export default function Page() {
  return (
    <>
      <div className="grain" aria-hidden="true" />
      <div className="wrap">
        <header className="pt-[1.7rem]">
          <span
            className="logo logo-top block text-ink"
            role="img"
            aria-label="Sangati"
          >
            <SiteLogo />
          </span>
        </header>
        <Hero />
        <Ledger />
        <Band />
        <Steps />
        <Limits />
        <DevFooter />
      </div>
    </>
  );
}
