import { QueryClient, useQuery } from "@tanstack/react-query";
import type { ClassList, Stats, User, Vocabulary, Word } from "../../shared/types.ts";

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
    if (response.status === 401 && !path.startsWith("/auth/")) { clearSaved(); queryClient.setQueryData(["me"], null); }
    throw new ApiError(response.status, data?.error ?? "The server didn't respond properly. Try again.", data?.field);
  }
  return data as T;
}

const SAVED = "saved:";
export function save(path: string, data: unknown) {
  try { localStorage.setItem(SAVED + path, JSON.stringify(data)); } catch { /* Storage is full or blocked: only offline use suffers. */ }
}
/** Removes one person's data from this device. The word list is the same for everyone and stays. */
export function clearSaved() {
  for (const key of Object.keys(localStorage)) if (key.startsWith(SAVED) && key !== `${SAVED}/vocabulary`) localStorage.removeItem(key);
}
/** Like api(), but falls back to the last saved answer when there is no connection. */
export async function savedApi<T>(path: string): Promise<T> {
  try {
    const data = await api<T>(path);
    save(path, data);
    return data;
  } catch (error) {
    const saved = error instanceof ApiError && error.status === 0 ? localStorage.getItem(SAVED + path) : null;
    if (saved) return JSON.parse(saved) as T;
    throw error;
  }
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
  // "always": requests must run offline too, so that saved data can be used.
  defaultOptions: { mutations: { networkMode: "always" }, queries: { networkMode: "always", retry: (count, error) => count < 2 && isTemporary(error), staleTime: 10_000 } },
});

export const useMe = () => useQuery({
  queryKey: ["me"],
  staleTime: Infinity,
  queryFn: () => savedApi<User>("/me").catch((error) => {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }),
});
export const useStats = () => useQuery({ queryKey: ["stats"], queryFn: () => savedApi<Stats>("/stats"), staleTime: 0 });
export const useClasses = () => useQuery({ queryKey: ["classes"], queryFn: () => savedApi<ClassList>("/classes") });
export const useVocabulary = () => useQuery({
  queryKey: ["vocabulary"],
  staleTime: Infinity,
  queryFn: async () => {
    const data = await savedApi<Vocabulary>("/vocabulary");
    return { ...data, byId: new Map<number, Word>(data.words.map((w) => [w.id, w])) };
  },
});
