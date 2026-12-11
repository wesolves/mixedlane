import { useSyncExternalStore } from "react";

let pending: Promise<boolean> | null = null;
let complete: ((verified: boolean) => void) | null = null;
const subscribers = new Set<() => void>();
const publish = () => subscribers.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
};

export const useVerificationPrompt = () => useSyncExternalStore(subscribe, () => !!pending);

export function requestVerification(): Promise<boolean> {
  if (!subscribers.size) return Promise.resolve(false);
  if (!pending) {
    pending = new Promise<boolean>((resolve) => { complete = resolve; });
    publish();
  }
  return pending;
}

export function finishVerification(verified: boolean) {
  complete?.(verified);
  complete = null;
  pending = null;
  publish();
}
