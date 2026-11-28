import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, CircleAlert, Square, Terminal } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { JobStatus } from "@/api/types";
import { CodeFigure } from "@/components/brand/CodeFigure";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { LogFigure } from "@/components/common/LogFigure";
import { SectionCard } from "@/components/common/SectionCard";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Collapse } from "@/components/motion/primitives";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { isActive, keys, useCancelJob, useJob } from "@/hooks/queries";
import { useJobStream } from "@/hooks/useJobStream";
import { formatDate, formatDuration } from "@/lib/format";
import { reduceTagEvents, reduceTrainEvents, trainedModelName } from "@/lib/jobProgress";
import { cn } from "@/lib/utils";
import { TagJourney } from "./TagJourney";
import { TrainingJourney } from "./TrainingJourney";

/** A disclosure that keeps the raw command and log out of the way until asked for. */
function TechnicalDetails({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-4 border-t border-border/60 pt-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-md text-body font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Terminal aria-hidden="true" className="size-4" />
        Technical details
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 transition-transform duration-200", open && "rotate-180")}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <Collapse>
            <div className="flex min-w-0 flex-col gap-4">{children}</div>
          </Collapse>
        )}
      </AnimatePresence>
    </div>
  );
}

interface JobPanelProps {
  jobId: string;
  /** Called once when the stream reports the job's final status. */
  onFinished?: (status: JobStatus) => void;
}

/**
 * Container: follows one job over SSE (live or replayed from the backlog for finished jobs)
 * and renders the matching journey (labelling or training) and a cancel button. The command
 * and log sit behind a collapsed "Technical details" disclosure.
 */
export function JobPanel({ jobId, onFinished }: JobPanelProps) {
  const client = useQueryClient();
  const job = useJob(jobId);
  const stream = useJobStream(jobId);
  const cancel = useCancelJob();
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  useEffect(() => {
    if (!stream.status) return;
    client.invalidateQueries({ queryKey: keys.jobs });
    onFinishedRef.current?.(stream.status);
  }, [stream.status, client]);

  const kind = job.data?.kind ?? (jobId.startsWith("train") ? "train" : "tag");
  const tagState = useMemo(
    () => (kind === "tag" ? reduceTagEvents(stream.events) : null),
    [kind, stream.events],
  );
  const trainState = useMemo(
    () => (kind === "train" ? reduceTrainEvents(stream.events) : null),
    [kind, stream.events],
  );

  const status: JobStatus = stream.status ?? job.data?.status ?? "queued";
  const running = isActive({ status });
  const epochs = Number(job.data?.params?.epochs) || undefined;
  const model =
    kind === "train" && status === "succeeded" && job.data
      ? trainedModelName(job.data.argv, job.data.params)
      : null;

  const paramDataset = job.data?.params?.dataset ? String(job.data.params.dataset) : null;
  const tagDataset = kind === "tag" ? (tagState?.done?.dataset ?? paramDataset) : null;

  const onCancel = () =>
    cancel.mutate(jobId, {
      onSuccess: () => toast.success("Cancellation requested"),
      onError: (error) => toast.error("Could not cancel the job", { description: errorMessage(error) }),
    });

  const technical = (
    <>
      {trainState?.device && (
        <p className="text-body text-muted-foreground">
          Running on <strong className="text-foreground">{trainState.device.device}</strong>
        </p>
      )}
      {job.data?.argv && (
        <CodeFigure caption="Command" preClassName="whitespace-pre-wrap break-all">
          {job.data.argv.join(" ")}
        </CodeFigure>
      )}
      <LogFigure lines={stream.lines} />
    </>
  );

  return (
    <SectionCard
      title={
        <span className="flex flex-wrap items-center gap-3">
          <span>{kind === "tag" ? "Labelling job" : "Training job"}</span>
          <StatusBadge status={status} />
        </span>
      }
      actions={
        running && (
          <Button variant="destructive" size="sm" onClick={onCancel} disabled={cancel.isPending}>
            <Square />
            {cancel.isPending ? "Cancelling..." : "Cancel"}
          </Button>
        )
      }
    >
      <p className="flex flex-wrap gap-x-2 font-mono text-caption break-all text-text-3">
        <span>{jobId}</span>
        {job.data?.started_at && <span>· started {formatDate(job.data.started_at)}</span>}
        {job.data?.started_at && (
          <span>· {formatDuration(job.data.started_at, running ? null : job.data.ended_at)}</span>
        )}
        {stream.returncode !== null && <span>· exit code {stream.returncode}</span>}
      </p>
      <ErrorAlert error={job.error} />
      {job.data?.error && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription className="break-words">{job.data.error}</AlertDescription>
        </Alert>
      )}
      {status === "failed" && !job.data?.error && stream.status && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>
            The job failed. Check the log under Technical details.
          </AlertDescription>
        </Alert>
      )}
      {tagState && (
        <TagJourney
          state={tagState}
          status={status}
          generates={job.data ? Number(job.data.params?.generate) > 0 : undefined}
          datasetHref={tagDataset ? `/swift/datasets/${encodeURIComponent(tagDataset)}` : null}
        />
      )}
      {trainState && (
        <TrainingJourney
          state={trainState}
          epochsPlanned={epochs}
          status={status}
          modelHref={model ? `/swift/models/${encodeURIComponent(model)}` : null}
        />
      )}
      <TechnicalDetails>{technical}</TechnicalDetails>
    </SectionCard>
  );
}
