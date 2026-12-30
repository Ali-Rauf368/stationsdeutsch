import { useSyncExternalStore } from "react";
import type { Rating, StudyCard, User } from "../../shared/types.ts";
import { api, ApiError, queryClient } from "./api.ts";

export interface PendingReview { id: string; wordId: number; rating: Rating; reviewedAt: number }

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  for (const e of ["storage", "online", "offline"]) window.addEventListener(e, listener);
  return () => {
    listeners.delete(listener);
    for (const e of ["storage", "online", "offline"]) window.removeEventListener(e, listener);
  };
};

// Answers wait under the learner's own key, so nobody else who signs in on this device can send them.
const key = (userId: number) => `outbox:${userId}`;
export function pendingReviews(userId: number): PendingReview[] {
  try { return JSON.parse(localStorage.getItem(key(userId)) ?? "[]"); } catch { return []; }
}
const store = (userId: number, items: PendingReview[]) => { localStorage.setItem(key(userId), JSON.stringify(items)); notify(); };
export const forgetPending = (userId: number) => { localStorage.removeItem(key(userId)); notify(); };

export const usePendingCount = (userId: number) => useSyncExternalStore(subscribe, () => pendingReviews(userId).length);
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);

let running: Promise<void> | null = null;
/** Sends waiting answers in order. Safe to call at any time: the server ignores ids it has seen. */
export function sync(userId: number): Promise<void> {
  running ??= send(userId).finally(() => { running = null; });
  return running;
}

async function send(userId: number) {
  let sent = 0;
  for (let next = pendingReviews(userId)[0]; next; next = pendingReviews(userId)[0]) {
    const { id } = next;
    try {
      await api<StudyCard>("/study/reviews", "POST", next);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      // Keep the answer unless the server says it can never be accepted.
      if (![400, 404, 409].includes(status)) break;
    }
    store(userId, pendingReviews(userId).filter((r) => r.id !== id));
    sent++;
  }
  if (sent) {
    void queryClient.invalidateQueries({ queryKey: ["stats"] });
    void queryClient.invalidateQueries({ queryKey: ["classes"] });
  }
}

export function addReview(user: User, wordId: number, rating: Rating, reviewedAt: number) {
  store(user.id, [...pendingReviews(user.id), { id: randomId(), wordId, rating, reviewedAt }]);
  void sync(user.id);
}

/** crypto.randomUUID needs HTTPS; this also works on a plain-HTTP home network. */
function randomId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
