import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { EndpointMode } from "@/api/gatewayTypes";
import { CodeFigure } from "@/components/brand/CodeFigure";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { snippets } from "@/lib/gateway";

const LANGUAGES = [
  { id: "curl", label: "curl" },
  { id: "javascript", label: "JavaScript" },
  { id: "python", label: "Python" },
] as const;

type Language = (typeof LANGUAGES)[number]["id"];

interface EndpointSnippetsProps {
  baseUrl: string;
  slug: string;
  mode: EndpointMode;
}

/** Presentational: ready-to-copy calls of an endpoint; the key comes from FALCO_API_KEY. */
export function EndpointSnippets({ baseUrl, slug, mode }: EndpointSnippetsProps) {
  const [language, setLanguage] = useState<Language>("curl");
  const [copied, setCopied] = useState<Language | null>(null);
  const code = snippets({ baseUrl, slug, mode });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code[language]);
      setCopied(language);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };

  return (
    <Tabs value={language} onValueChange={(value) => setLanguage(value as Language)} className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList>
          {LANGUAGES.map((item) => (
            <TabsTrigger key={item.id} value={item.id}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <Button variant="outline" size="sm" onClick={copy}>
          {copied === language ? <Check /> : <Copy />}
          {copied === language ? "Copied" : "Copy"}
        </Button>
      </div>
      {LANGUAGES.map((item) => (
        <TabsContent key={item.id} value={item.id} className="min-w-0">
          <CodeFigure caption={item.label} label={`${item.label} example`}>
            {code[item.id]}
          </CodeFigure>
        </TabsContent>
      ))}
      <p className="mt-2 text-caption text-text-3">
        Set <code className="font-mono">FALCO_API_KEY</code> to a key from API keys. Add{" "}
        <code className="font-mono">?async=true</code> to queue long calls and poll{" "}
        <code className="font-mono">GET /v1/requests/&#123;request_id&#125;</code>.
      </p>
    </Tabs>
  );
}
