import { QueryClient, useQuery } from "@tanstack/react-query";
import type { Stats, User, Vocabulary, Word } from "../../shared/types.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly field: string | undefined;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // The session ended: showing the sign-in page is the only useful next step.
    if (response.status === 401 && !path.startsWith("/auth/")) queryClient.setQueryData(["me"], null);
    throw new ApiError(response.status, data?.error ?? "The server didn't respond properly. Try again.", data?.field);
  }
  return data as T;
}

const isTemporary = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500);

/** Repeats a request that is safe to send twice. */
export async function withRetry<T>(request: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await request(); } catch (error) {
      if (attempt === 3 || !isTemporary(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 600));
    }
  }
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (count, error) => count < 2 && isTemporary(error), staleTime: 10_000 } },
});

export const useMe = () => useQuery({
  queryKey: ["me"],
  staleTime: Infinity,
  queryFn: () => api<User>("/me").catch((error) => {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }),
});
export const useStats = () => useQuery({ queryKey: ["stats"], queryFn: () => api<Stats>("/stats"), staleTime: 0 });
export const useVocabulary = () => useQuery({
  queryKey: ["vocabulary"],
  staleTime: Infinity,
  queryFn: async () => {
    const data = await api<Vocabulary>("/vocabulary");
    return { ...data, byId: new Map<number, Word>(data.words.map((w) => [w.id, w])) };
  },
});
