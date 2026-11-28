import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import { JobPanel } from "@/components/jobs/JobPanel";
import { TabHeader } from "@/components/swift/TabHeader";
import { Button } from "@/components/ui/button";
import { keys, useJob } from "@/hooks/queries";
import { trainedModelName } from "@/lib/jobProgress";

/** Container: one training run followed live; once it succeeds, a way to its model. */
export function TrainingRunPage() {
  const jobId = useParams().jobId ?? "";
  const client = useQueryClient();
  const job = useJob(jobId);
  const model = job.data ? trainedModelName(job.data.argv, job.data.params) : null;
  const done = job.data?.status === "succeeded";

  const onFinished = useCallback(() => {
    client.invalidateQueries({ queryKey: keys.models });
    client.invalidateQueries({ queryKey: keys.job(jobId) });
  }, [client, jobId]);

  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        back={{ to: "/swift/training", label: "Training" }}
        title={job.data?.params?.dataset ? `Training on ${job.data.params.dataset}` : "Training run"}
        actions={
          done &&
          model && (
            <Button asChild>
              <Link to={`/swift/models/${encodeURIComponent(model)}`}>
                Open model
                <ArrowRight />
              </Link>
            </Button>
          )
        }
      />
      <JobPanel key={jobId} jobId={jobId} onFinished={onFinished} />
    </div>
  );
}
