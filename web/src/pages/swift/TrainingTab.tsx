import { Plus, Search, TrendingUp } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "@/components/common/EmptyState";
import { EntityGrid } from "@/components/common/EntityGrid";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { SearchInput } from "@/components/common/SearchInput";
import { TabHeader } from "@/components/swift/TabHeader";
import { TrainingRunCard } from "@/components/swift/TrainingRunCard";
import { Button } from "@/components/ui/button";
import { isActive, useJob, useTrainJobs } from "@/hooks/queries";
import { currentEpoch, reduceTrainEvents } from "@/lib/jobProgress";
import { matchesName } from "@/lib/utils";

/** Container: tab 3 of Falco-Swift, every training run of the project as a card. */
export function TrainingTab() {
  const jobs = useTrainJobs();
  const [filter, setFilter] = useState("");
  const list = jobs.data ?? [];
  const shown = list.filter((job) => matchesName(`${job.id} ${job.params?.dataset ?? ""}`, filter));
  const running = list.find(isActive);
  // The list leaves events out; only the running job needs them, for its epoch.
  const detail = useJob(running?.id ?? null);
  const epoch = useMemo(() => {
    const total = Number(running?.params?.epochs);
    if (!running || !total) return null;
    return currentEpoch(reduceTrainEvents(detail.data?.events ?? []), total);
  }, [running, detail.data?.events]);

  const newTraining = (
    <Button asChild>
      <Link to="/swift/training/new">
        <Plus />
        New training
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        title="Training"
        description="Each run fine-tunes an encoder on a dataset and calibrates it into a model."
        actions={
          <>
            {list.length > 0 && <SearchInput label="Filter runs" value={filter} onChange={setFilter} />}
            {newTraining}
          </>
        }
      />
      <ErrorAlert error={jobs.error} title="Could not load the training runs" />
      {!jobs.error && (
        <EntityGrid
          label="Training runs"
          loading={jobs.isPending}
          empty={
            list.length === 0 ? (
              <EmptyState icon={TrendingUp} action={newTraining}>
                No training runs yet. Train a model on one of your datasets.
              </EmptyState>
            ) : (
              <EmptyState icon={Search}>No run matches "{filter}".</EmptyState>
            )
          }
        >
          {shown.map((job) => (
            <TrainingRunCard key={job.id} job={job} epoch={job.id === running?.id ? epoch : null} />
          ))}
        </EntityGrid>
      )}
    </div>
  );
}
