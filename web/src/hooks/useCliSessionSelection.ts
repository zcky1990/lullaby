import { useSyncExternalStore } from "react";
import { getSelectedCliSession, subscribeCliSessionSelection } from "@/lib/cli-sessions";

export function useCliSessionSelection() {
  return useSyncExternalStore(
    subscribeCliSessionSelection,
    getSelectedCliSession,
    getSelectedCliSession,
  );
}
