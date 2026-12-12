import { useSyncExternalStore } from "react";

const mobile = window.matchMedia?.("(max-width: 767px)");

function subscribe(listener: () => void) {
  mobile?.addEventListener("change", listener);
  return () => mobile?.removeEventListener("change", listener);
}

export function useReadOnly() {
  return useSyncExternalStore(subscribe, () => mobile?.matches ?? false);
}

