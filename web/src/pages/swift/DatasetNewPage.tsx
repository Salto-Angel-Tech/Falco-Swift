import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { Meta, ParamValue } from "@/api/types";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { DatasetSummaryCard } from "@/components/data/DatasetSummaryCard";
import { JobPanel } from "@/components/jobs/JobPanel";
import { LabellingWizard } from "@/components/swift/labelling/LabellingWizard";
import { TabHeader } from "@/components/swift/TabHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEFAULT_NAME,
  keys,
  useDataSummary,
  useDatasetNames,
  useRunningJob,
  useStartJob,
} from "@/hooks/queries";
import { useParamValues } from "@/hooks/useJobTarget";
import { datasetHasRows, newDatasetJobId } from "@/lib/labelling";

/** A first dataset needs examples: generate some unless the defaults say otherwise. */
const FIRST_GENERATE = 50;

/**
 * Container: create a dataset (or add rows to the one in ?dataset=) by running a teacher
 * LLM labelling job.
 */
export function DatasetNewPage() {
  const client = useQueryClient();
  const target = useSearchParams()[0].get("dataset");
  const seed = useCallback(
    (defaults: Record<string, ParamValue>, meta: Meta) => {
      const provider = String(defaults.provider ?? meta.providers[0] ?? "");
      const hasSource = Number(defaults.generate) > 0 || String(defaults.states ?? "").trim() !== "";
      return {
        ...defaults,
        ...(hasSource ? {} : { generate: FIRST_GENERATE }),
        ...(target ? { dataset: target } : {}),
        provider,
        model: defaults.model ?? meta.default_models[provider] ?? "",
      };
    },
    [target],
  );
  const { meta, values, ready, set } = useParamValues("tag", seed);
  // Only a job started here in this visit, or the one running now: never an old one.
  const [startedId, setStartedId] = useState<string | null>(null);
  const runningJob = useRunningJob("tag");
  const jobId = newDatasetJobId(startedId, runningJob?.id);
  const start = useStartJob("tag");
  const running = !!runningJob;
  const names = useDatasetNames();
  const [summaryDataset, setSummaryDataset] = useState<string | null>(null);

  const dataset = summaryDataset ?? String(values.dataset || DEFAULT_NAME);
  const hasRows = datasetHasRows(useDataSummary(dataset).data);

  const onStart = (params: Record<string, ParamValue>) => {
    start.mutate(params, {
      onSuccess: (job) => {
        setStartedId(job.id);
        setSummaryDataset(String(params.dataset ?? DEFAULT_NAME));
        toast.success("Labelling job started", { description: job.id });
      },
      onError: (error) =>
        toast.error("Could not start the labelling job", { description: errorMessage(error) }),
    });
  };

  const onFinished = useCallback(() => {
    client.invalidateQueries({ queryKey: keys.data(dataset) });
    client.invalidateQueries({ queryKey: keys.datasets }); // also the dataset summaries
  }, [client, dataset]);

  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        back={{ to: "/swift/datasets", label: "Datasets" }}
        title={target ? `Label more rows for ${target}` : "New dataset"}
        description="A teacher AI answers your questions for each example and saves the answers as labelled rows, in four short steps."
        actions={
          hasRows && (
            <Button asChild variant="outline">
              <Link to={`/swift/datasets/${encodeURIComponent(dataset)}`}>
                Open dataset {dataset}
                <ArrowRight />
              </Link>
            </Button>
          )
        }
      />
      {jobId && <JobPanel key={jobId} jobId={jobId} onFinished={onFinished} />}
      <ErrorAlert error={meta.error} />
      {ready && meta.data ? (
        <LabellingWizard
          values={values}
          meta={meta.data}
          names={names.data}
          append={target}
          blocked={running}
          starting={start.isPending}
          onChange={set}
          onStart={onStart}
        />
      ) : (
        !meta.error && <Skeleton className="h-96 rounded-xl" />
      )}
      <ErrorAlert error={start.error} />
      {/* Only when it has something to show: an empty new dataset needs no card. */}
      {(target || startedId || hasRows) && <DatasetSummaryCard dataset={dataset} />}
    </div>
  );
}
