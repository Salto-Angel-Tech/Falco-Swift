import { Tags, TrendingUp } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { DatasetSummaryCard } from "@/components/data/DatasetSummaryCard";
import { TabHeader } from "@/components/swift/TabHeader";
import { Button } from "@/components/ui/button";

/** Container: one labelled dataset with the next steps it allows. */
export function DatasetDetailPage() {
  const name = useParams().name ?? "";
  const query = `?dataset=${encodeURIComponent(name)}`;
  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        back={{ to: "/swift/datasets", label: "Datasets" }}
        title={name}
        description="Rows labelled by a teacher LLM. Label more rows or train a model on it."
        actions={
          <>
            <Button asChild variant="outline">
              <Link to={`/swift/datasets/new${query}`}>
                <Tags />
                Label more rows
              </Link>
            </Button>
            <Button asChild>
              <Link to={`/swift/training/new${query}`}>
                <TrendingUp />
                Train a model with this dataset
              </Link>
            </Button>
          </>
        }
      />
      <DatasetSummaryCard dataset={name} />
    </div>
  );
}
