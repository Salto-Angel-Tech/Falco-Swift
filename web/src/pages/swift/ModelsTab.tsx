import { Boxes, Plus, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import { EmptyState } from "@/components/common/EmptyState";
import { EntityGrid } from "@/components/common/EntityGrid";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { SearchInput } from "@/components/common/SearchInput";
import { TrainRunningWarning } from "@/components/jobs/TrainRunningWarning";
import { ModelCard } from "@/components/swift/ModelCard";
import { TabHeader } from "@/components/swift/TabHeader";
import { Button } from "@/components/ui/button";
import { useLoadModel, useModels } from "@/hooks/queries";
import { matchesName } from "@/lib/utils";

/** Container: tab 4 of Falco-Swift, every trained model of the project as a card. */
export function ModelsTab() {
  const models = useModels();
  const load = useLoadModel();
  const [filter, setFilter] = useState("");
  const list = models.data ?? [];
  const shown = list.filter((model) => matchesName(model.name, filter));

  const onLoad = (folder: string) =>
    load.mutate(folder, {
      onSuccess: (model) => toast.success(`Loaded ${model.folder}`, { description: `on ${model.device}` }),
      onError: (error) => toast.error(`Could not load ${folder}`, { description: errorMessage(error) }),
    });

  const trainModel = (
    <Button asChild>
      <Link to="/swift/training/new">
        <Plus />
        Train a new model
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        title="Models"
        description="Trained, calibrated classifiers. Load one to serve it, try it in the playground or evaluate it."
        actions={
          <>
            {list.length > 0 && <SearchInput label="Filter models" value={filter} onChange={setFilter} />}
            {trainModel}
          </>
        }
      />
      <TrainRunningWarning />
      <ErrorAlert error={models.error ?? load.error} title="Could not load the models" />
      {!models.error && (
        <EntityGrid
          label="Models"
          loading={models.isPending}
          empty={
            list.length === 0 ? (
              <EmptyState icon={Boxes} action={trainModel}>
                No models yet. Training is a guided four-step flow: pick a labelled dataset, a
                starting model and how long to train, then follow its progress.
              </EmptyState>
            ) : (
              <EmptyState icon={Search}>No model matches "{filter}".</EmptyState>
            )
          }
        >
          {shown.map((model) => (
            <ModelCard
              key={model.folder}
              model={model}
              onLoad={onLoad}
              disabled={load.isPending}
              loading={load.isPending && load.variables === model.folder}
            />
          ))}
        </EntityGrid>
      )}
    </div>
  );
}
