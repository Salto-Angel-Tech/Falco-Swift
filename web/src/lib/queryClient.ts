import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/api/client";

/** The studio's query client; one per project so no cached data ever crosses projects. */
export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        // Client errors (400/404/409) will not change on retry.
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
      },
    },
  });
}
