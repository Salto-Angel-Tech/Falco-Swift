import { RefreshCw } from "lucide-react";
import { Chip, ChipList } from "@/components/brand/Chip";
import { MonoLabel } from "@/components/brand/Eyebrow";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { SectionCard } from "@/components/common/SectionCard";
import { StatGrid } from "@/components/common/StatGrid";
import { SampleTable } from "@/components/data/SampleTable";
import { Button } from "@/components/ui/button";
import { useDataSummary } from "@/hooks/queries";
import { sampleTable } from "@/lib/datasetSample";

/** Container: summary of a labelled dataset (GET /api/data). */
export function DatasetSummaryCard({ dataset }: { dataset: string }) {
  const summary = useDataSummary(dataset);
  const data = summary.data;
  const questions = Object.entries(data?.questions ?? {});
  const sample = sampleTable(data?.sample ?? []);
  return (
    <SectionCard
      title={
        <span className="flex flex-wrap items-baseline gap-2">
          Dataset <code className="text-body font-normal text-primary">{dataset}</code>
        </span>
      }
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => summary.refetch()}
          disabled={summary.isFetching}
        >
          <RefreshCw className={summary.isFetching ? "animate-spin" : undefined} />
          Refresh
        </Button>
      }
    >
      <ErrorAlert error={summary.error} />
      {data && !data.exists && <p className="text-body text-text-3">The dataset is empty or does not exist yet.</p>}
      {data && data.exists && (
        <>
          <StatGrid
            stats={[
              { label: "rows", value: data.rows },
              { label: "usable rows", value: data.usable },
              { label: "distinct states", value: data.states },
              { label: "questions", value: questions.length },
            ]}
          />
          {questions.length > 0 && (
            <div className="flex flex-col gap-3">
              <MonoLabel>Usable rows per question</MonoLabel>
              <ChipList>
                {questions.map(([name, count]) => (
                  <Chip key={name}>
                    {name}
                    <span className="font-mono text-caption text-primary">{count}</span>
                  </Chip>
                ))}
              </ChipList>
            </div>
          )}
          {sample.rows.length > 0 && (
            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex items-baseline gap-2">
                <MonoLabel>Sample</MonoLabel>
                <span className="font-mono text-caption text-text-3">
                  {sample.rows.length} {sample.rows.length === 1 ? "state" : "states"}
                </span>
              </div>
              <SampleTable table={sample} />
            </div>
          )}
        </>
      )}
    </SectionCard>
  );
}
