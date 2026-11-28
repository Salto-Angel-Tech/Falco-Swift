import { ArrowRight } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Eyebrow } from "@/components/brand/Eyebrow";
import { SWIFT_TABS } from "@/components/layout/nav";
import { LabelStatus, ServeStatus, TrainStatus } from "@/components/overview/StepStatuses";
import { fadeUp, stagger } from "@/lib/motion";

const [, DATASETS_TAB, TRAINING_TAB, MODELS_TAB] = SWIFT_TABS;

const PANELS: { title: string; to: string; cta: string; status: ReactNode }[] = [
  { title: "Label", to: DATASETS_TAB.to, cta: "Open datasets", status: <LabelStatus /> },
  { title: "Train", to: TRAINING_TAB.to, cta: "Open training", status: <TrainStatus /> },
  { title: "Serve", to: MODELS_TAB.to, cta: "Open models", status: <ServeStatus /> },
];

const LIST = stagger(0.06, 0.05);

/** Compact strip with the live Label, Train and Serve statuses, each linking to its tab. */
export function LiveStatusStrip() {
  return (
    <section aria-labelledby="live-status-title">
      <Eyebrow>Live</Eyebrow>
      <h2 id="live-status-title" className="mt-2 text-headline-md">
        Live status
      </h2>
      <m.ul variants={LIST} className="mt-4 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-3">
        {PANELS.map((panel) => (
          <m.li key={panel.title} variants={fadeUp} className="glass-subtle flex min-w-0 flex-col rounded-xl border p-4">
            <h3 className="mb-3 text-headline-sm">{panel.title}</h3>
            <div className="flex-1">{panel.status}</div>
            <Link
              to={panel.to}
              className="group mt-4 inline-flex w-fit items-center gap-1.5 text-caption font-semibold text-primary hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {panel.cta}
              <ArrowRight aria-hidden="true" className="size-3.5 transition-transform duration-300 ease-brand group-hover:translate-x-0.5" />
            </Link>
          </m.li>
        ))}
      </m.ul>
    </section>
  );
}
