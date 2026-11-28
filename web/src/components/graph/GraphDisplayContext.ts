import { createContext, useContext } from "react";
import type { AgentsById } from "@/lib/adkGraph";

/** What custom nodes need to render besides their own config: agent names and the routed path. */
export interface GraphDisplay {
  agents: AgentsById;
  /** Node ids on the last routed path; null when no test result is shown. */
  highlighted: Set<string> | null;
}

export const GraphDisplayContext = createContext<GraphDisplay>({ agents: {}, highlighted: null });

export function useGraphDisplay(): GraphDisplay {
  return useContext(GraphDisplayContext);
}
