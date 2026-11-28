import { KeyRound, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { SectionCard } from "@/components/common/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface ApiKeyPanelProps {
  hasKey: boolean;
  onSave: (apiKey: string) => void;
  onClear: () => void;
  pending?: boolean;
  error?: unknown;
}

/** Presentational: store or clear an agent's API key. The key is write-only and never shown. */
export function ApiKeyPanel({ hasKey, onSave, onClear, pending = false, error }: ApiKeyPanelProps) {
  const [apiKey, setApiKey] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!apiKey.trim()) return;
    onSave(apiKey.trim());
    setApiKey("");
  };

  return (
    <SectionCard
      title="API key"
      icon={KeyRound}
      actions={hasKey ? <Badge variant="success">key stored</Badge> : <Badge variant="muted">no key</Badge>}
    >
      <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={submit}>
        <Field
          label="API key"
          className="flex-1"
          hint="Stored encrypted on the server; it is never sent back to the browser."
        >
          <Input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={hasKey ? "Replace the stored key" : "sk-..."}
            className="font-mono"
          />
        </Field>
        <div className="flex gap-2 sm:mb-6">
          <Button type="submit" disabled={pending || !apiKey.trim()}>
            Store key
          </Button>
          {hasKey && (
            <Button type="button" variant="destructive" disabled={pending} onClick={onClear}>
              <Trash2 />
              Clear key
            </Button>
          )}
        </div>
      </form>
      <ErrorAlert error={error} />
    </SectionCard>
  );
}
