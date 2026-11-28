import { Check, Copy, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { CreatedApiKey } from "@/api/gatewayTypes";
import { SectionCard } from "@/components/common/SectionCard";
import { Button } from "@/components/ui/button";

interface ApiKeySecretProps {
  apiKey: CreatedApiKey;
  /** The user saved it: the parent forgets the secret. */
  onDone: () => void;
}

/** Presentational: a new key's secret, shown this one time only. */
export function ApiKeySecret({ apiKey, onDone }: ApiKeySecretProps) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(apiKey.token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <SectionCard
      title={`Key “${apiKey.name}” created`}
      footer={
        <Button className="ml-auto" onClick={onDone}>
          <Check />
          I saved it
        </Button>
      }
    >
      <div role="alert" className="flex gap-3 rounded-xl bg-warning-surface p-3 text-body text-warning-text">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          Copy this key now and store it somewhere safe, like a secrets manager. You won't see it again: Falco only
          keeps a fingerprint of it.
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
        <code
          className="min-w-0 flex-1 rounded-md bg-surface-low px-3 py-2.5 font-mono text-code-sm break-all text-foreground select-all"
          aria-label="New API key"
        >
          {apiKey.token}
        </code>
        <Button variant="outline" onClick={copy} aria-label={copied ? "Copied" : "Copy key"}>
          {copied ? <Check /> : <Copy />}
          {copied ? "Copied" : "Copy key"}
        </Button>
      </div>
      <p className="text-caption text-text-3">
        Send it as <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>.
      </p>
    </SectionCard>
  );
}
