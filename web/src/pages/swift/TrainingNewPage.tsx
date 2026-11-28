import { useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { ParamValue } from "@/api/types";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { DatasetSummaryCard } from "@/components/data/DatasetSummaryCard";
import { TabHeader } from "@/components/swift/TabHeader";
import { TrainingWizard } from "@/components/swift/training/TrainingWizard";
import { Skeleton } from "@/components/ui/skeleton";
import { useDataSummary, useDatasetNames, useRunningJob, useStartJob } from "@/hooks/queries";
import { useParamValues } from "@/hooks/useJobTarget";

/** Container: a step-by-step guide to start a training run (on ?dataset=, when given), then follow it. */
export function TrainingNewPage() {
  const navigate = useNavigate();
  const target = useSearchParams()[0].get("dataset");
  const seed = useCallback(
    (defaults: Record<string, ParamValue>) => (target ? { ...defaults, dataset: target } : defaults),
    [target],
  );
  const { meta, values, ready, set } = useParamValues("train", seed);
  const start = useStartJob("train");
  const running = useRunningJob("train");
  const names = useDatasetNames();
  const dataset = values.dataset ? String(values.dataset) : "";
  const summary = useDataSummary(dataset);

  const onStart = (params: Record<string, ParamValue>) => {
    start.mutate(params, {
      onSuccess: (job) => {
        toast.success("Training job started", { description: job.id });
        navigate(`/swift/training/${encodeURIComponent(job.id)}`);
      },
      onError: (error) =>
        toast.error("Could not start the training job", { description: errorMessage(error) }),
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        back={{ to: "/swift/training", label: "Training" }}
        title="New training"
        description="Teach a multilingual encoder to answer your questions from a labelled dataset, in four short steps."
      />
      {running && (
        <p className="rounded-xl bg-warning-surface px-4 py-3 text-body text-warning-text">
          One training runs at a time.{" "}
          <Link
            to={`/swift/training/${encodeURIComponent(running.id)}`}
            className="font-semibold underline underline-offset-4"
          >
            Watch the running one
          </Link>
          .
        </p>
      )}
      <ErrorAlert error={meta.error} />
      {ready && meta.data ? (
        <TrainingWizard
          values={values}
          defaults={meta.data.defaults.train}
          datasetNames={names.data?.data}
          datasetPreview={<DatasetSummaryCard dataset={dataset} />}
          examples={summary.data?.exists ? summary.data.usable : null}
          blocked={!!running}
          starting={start.isPending}
          onChange={(key, value) => set(key, value)}
          onStart={onStart}
        />
      ) : (
        !meta.error && <Skeleton className="h-96 rounded-xl" />
      )}
      <ErrorAlert error={start.error} />
    </div>
  );
}
