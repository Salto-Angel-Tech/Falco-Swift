import { ArrowRight, Bot, Zap, type LucideIcon } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import { Eyebrow } from "@/components/brand/Eyebrow";
import { AGENTS_PATH, SWIFT_LABEL, SWIFT_PATH } from "@/components/layout/nav";
import { fadeUp, stagger } from "@/lib/motion";

interface Pillar {
  icon: LucideIcon;
  title: string;
  tag: string;
  body: string;
  to: string;
  cta: string;
}

const PILLARS: Pillar[] = [
  {
    icon: Zap,
    title: SWIFT_LABEL,
    tag: "Decision model",
    body: "Questions → labelled data → trained model → calibrated answers in milliseconds.",
    to: SWIFT_PATH,
    cta: `Open ${SWIFT_LABEL}`,
  },
  {
    icon: Bot,
    title: "Falco ADK",
    tag: "Agent gateway",
    body: "Falco routes each request to agents that each have their own knowledge base and API key.",
    to: AGENTS_PATH,
    cta: "Open agents",
  },
];

const PILLAR_LIST = stagger(0.08, 0.05);

/** Presentational: what Falco is, and its two pillars with a link each. */
export function OverviewHero() {
  return (
    <section className="relative -mx-4 overflow-x-clip px-4 pt-6 pb-2 md:-mx-6 md:px-6 md:pt-10">
      <div className="relative max-w-[760px]">
        <Eyebrow>Falco Studio</Eyebrow>
        <h1 className="mt-4 text-[clamp(26px,3.4vw,38px)] leading-[1.15]">
          From an LLM's judgment to the right agent
        </h1>
        <p className="mt-5 max-w-[640px] text-[15px] leading-[1.6] text-muted-foreground">
          Falco turns an LLM's judgment into a small, fast, calibrated decision model — and uses it
          as a gateway that sends each request to the right AI agent.
        </p>
      </div>
      <m.ul
        variants={PILLAR_LIST}
        className="relative mt-8 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-2"
      >
        {PILLARS.map(({ icon: Icon, title, tag, body, to, cta }) => (
          <m.li key={title} variants={fadeUp} className="glass-subtle flex min-w-0 flex-col rounded-xl border p-5">
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-tint text-primary">
                <Icon aria-hidden="true" className="size-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-headline-sm">{title}</h2>
                <p className="label-caps text-text-3">{tag}</p>
              </div>
            </div>
            <p className="mt-3 flex-1 text-body text-muted-foreground">{body}</p>
            <Link
              to={to}
              className="group mt-4 inline-flex w-fit items-center gap-2 border-b border-transparent text-body font-semibold text-primary transition-colors hover:border-current focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {cta}
              <ArrowRight aria-hidden="true" className="size-4 transition-transform duration-300 ease-brand group-hover:translate-x-0.5" />
            </Link>
          </m.li>
        ))}
      </m.ul>
    </section>
  );
}
