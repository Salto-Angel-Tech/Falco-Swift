import { Database, Plus, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "@/components/common/EmptyState";
import { EntityGrid } from "@/components/common/EntityGrid";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { SearchInput } from "@/components/common/SearchInput";
import { DatasetCard } from "@/components/swift/DatasetCard";
import { TabHeader } from "@/components/swift/TabHeader";
import { Button } from "@/components/ui/button";
import { useDatasetSummaries } from "@/hooks/queries";
import { matchesName } from "@/lib/utils";

/** Container: tab 2 of Falco-Swift, every labelled dataset of the project as a card. */
export function DatasetsTab() {
  const summaries = useDatasetSummaries();
  const [filter, setFilter] = useState("");
  const list = summaries.data ?? [];
  const shown = list.filter((summary) => matchesName(summary.name, filter));

  const newDataset = (
    <Button asChild>
      <Link to="/swift/datasets/new">
        <Plus />
        New dataset
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        title="Datasets"
        description="Labelled rows a teacher LLM produced for your questions; a model trains on one of them."
        actions={
          <>
            {list.length > 0 && <SearchInput label="Filter datasets" value={filter} onChange={setFilter} />}
            {newDataset}
          </>
        }
      />
      <ErrorAlert error={summaries.error} title="Could not load datasets" />
      {!summaries.error && (
        <EntityGrid
          label="Datasets"
          loading={summaries.isPending}
          empty={
            list.length === 0 ? (
              <EmptyState icon={Database} action={newDataset}>
                No datasets yet. Create a dataset: a teacher LLM labels states with your questions.
              </EmptyState>
            ) : (
              <EmptyState icon={Search}>No dataset matches "{filter}".</EmptyState>
            )
          }
        >
          {shown.map((summary) => (
            <DatasetCard key={summary.name} summary={summary} />
          ))}
        </EntityGrid>
      )}
    </div>
  );
}
