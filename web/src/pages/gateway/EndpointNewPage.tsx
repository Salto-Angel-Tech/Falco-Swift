import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { EndpointWizard } from "@/components/gateway/EndpointWizard";
import { Skeleton } from "@/components/ui/skeleton";
import { useCreateEndpoint } from "@/hooks/gateway";
import { useDatasetNames } from "@/hooks/queries";
import { ENDPOINTS_PATH, endpointPath, useEndpointTargets } from "./useEndpointTargets";

/** Container: publish a new endpoint with the wizard, then open its page. */
export function EndpointNewPage() {
  const navigate = useNavigate();
  const { targets, loading, error } = useEndpointTargets();
  const names = useDatasetNames();
  const create = useCreateEndpoint();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="API"
        title="New endpoint"
        description="Publish a model, agent or graph so other applications can call it with an API key."
        back={{ to: ENDPOINTS_PATH, label: "Endpoints" }}
      />
      <ErrorAlert error={error} title="Could not load what can be published" />
      {loading ? (
        <Skeleton className="h-96 w-full rounded-xl" />
      ) : (
        <EndpointWizard
          targets={targets}
          questionSets={names.data?.questions ?? []}
          submitting={create.isPending}
          error={create.error}
          onSubmit={(body) =>
            create.mutate(body, {
              onSuccess: (endpoint) => {
                toast.success(`Published /v1/endpoints/${endpoint.slug}`);
                navigate(endpointPath(endpoint.id));
              },
            })
          }
        />
      )}
    </div>
  );
}
