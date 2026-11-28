import type { UseQueryResult } from "@tanstack/react-query";
import { m } from "motion/react";
import { useMemo } from "react";
import { ApiError } from "@/api/client";
import { GettingStartedChecklist } from "@/components/overview/GettingStartedChecklist";
import { Glossary } from "@/components/overview/Glossary";
import { HowItWorks } from "@/components/overview/HowItWorks";
import { LiveStatusStrip } from "@/components/overview/LiveStatusStrip";
import { NextStepCard } from "@/components/overview/NextStepCard";
import { OverviewHero } from "@/components/overview/OverviewHero";
import { modelDetailPath } from "@/components/layout/nav";
import { useAgents, useGraphs } from "@/hooks/adk";
import {
  useActiveModel,
  useDatasetNames,
  useDatasetSummaries,
  useModels,
} from "@/hooks/queries";
import { gettingStartedSteps } from "@/lib/gettingStarted";
import { stagger } from "@/lib/motion";

/** Sections reveal one after another. */
const SECTIONS = stagger(0.06, 0.05);

/**
 * A count from a query: its value once loaded, 0 when the resource does not exist yet (404),
 * and undefined (unknown) while loading or after any other error.
 */
function countOf<T>(query: UseQueryResult<T>, count: (data: T) => number): number | undefined {
  if (query.data !== undefined) return count(query.data);
  if (query.error instanceof ApiError && query.error.status === 404) return 0;
  return undefined;
}

/** Container: what Falco is, the user's next step, the checklist and live statuses. */
export function OverviewPage() {
  // Set names come from the rows themselves, so a listed set always holds something: one
  // request covers every question and case set, whatever it is called.
  const names = useDatasetNames();
  const datasets = useDatasetSummaries();
  const models = useModels();
  const active = useActiveModel();
  const agents = useAgents();
  const graphs = useGraphs();

  const questionSetCount = countOf(names, (sets) => sets.questions.length);
  const usableRows = countOf(datasets, (list) => list.reduce((sum, entry) => sum + entry.usable, 0));
  const modelCount = countOf(models, (list) => list.length);
  const hasActiveModel = active.data ? active.data.active !== null : undefined;
  const caseSetCount = countOf(names, (sets) => sets.cases.length);
  const agentCount = countOf(agents, (list) => list.length);
  const graphCount = countOf(graphs, (list) => list.length);

  // Evaluate the loaded model, else the newest one; the models list when there is none.
  const activeFolder = active.data?.active?.folder;
  const target =
    models.data?.find((model) => model.folder === activeFolder) ?? models.data?.[models.data.length - 1];
  const evaluateTo = target ? modelDetailPath(target.name, "tests") : undefined;

  const guide = useMemo(
    () =>
      gettingStartedSteps({
        questionSetCount,
        usableRows,
        modelCount,
        hasActiveModel,
        caseSetCount,
        agentCount,
        graphCount,
        evaluateTo,
      }),
    [
      questionSetCount,
      usableRows,
      modelCount,
      hasActiveModel,
      caseSetCount,
      agentCount,
      graphCount,
      evaluateTo,
    ],
  );

  const loading = [names, datasets, models, active, agents, graphs].some((q) => q.isLoading);

  return (
    <m.div variants={SECTIONS} className="flex flex-col gap-10 md:gap-12">
      <OverviewHero />
      <NextStepCard next={guide.next} loading={loading} evaluateTo={evaluateTo} />
      <GettingStartedChecklist guide={guide} />
      <HowItWorks />
      <LiveStatusStrip />
      <Glossary />
    </m.div>
  );
}
