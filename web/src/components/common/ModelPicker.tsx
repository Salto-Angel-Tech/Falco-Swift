import { useEffect } from "react";
import { errorMessage } from "@/api/client";
import type { ModelKind } from "@/api/types";
import { useModelCatalog } from "@/hooks/modelCatalog";
import { ModelSelect, type ModelSelectProps } from "./ModelSelect";

type Wired = "models" | "defaultId" | "loading" | "live" | "warning" | "onRefresh" | "refreshing";

export interface ModelPickerProps extends Omit<ModelSelectProps, Wired> {
  kind: ModelKind;
  /** Required for chat and embedding models; ignored for encoders. */
  provider?: string | null;
}

/** Container: a ModelSelect fed by the model catalog; an empty value gets the default. */
export function ModelPicker({ kind, provider, value, onChange, ...rest }: ModelPickerProps) {
  const catalog = useModelCatalog(kind, provider);
  const fallback = catalog.data?.default;

  useEffect(() => {
    if (!value && fallback) onChange(fallback);
  }, [value, fallback, onChange]);

  return (
    <ModelSelect
      {...rest}
      value={value}
      onChange={onChange}
      models={catalog.data?.models ?? []}
      defaultId={fallback}
      loading={catalog.isLoading}
      live={catalog.data?.live ?? false}
      warning={catalog.data?.warning ?? (catalog.error ? errorMessage(catalog.error) : null)}
      onRefresh={catalog.refresh}
      refreshing={catalog.refreshing}
    />
  );
}
