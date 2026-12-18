import { useCallback, useEffect, useState } from "react";
import {
  type CodeHostProvider,
  type CodeHostProviderStatus,
  codeHostLabel,
  fetchCodeHostState,
} from "@/lib/code-host";

export interface CodeHostInfo {
  /** Provider aktif project (null = belum ada integrasi code hosting). */
  provider: CodeHostProvider | null;
  label: string;
  requestKind: "PR" | "MR";
  providers: CodeHostProviderStatus[];
  loading: boolean;
  reload: () => void;
}

const EMPTY: CodeHostProviderStatus[] = [];

/**
 * NEXT-8: provider code hosting aktif untuk project (dipakai tab Git supaya
 * tombol "Buat PR" dan PR Inbox mengikuti GitHub/GitLab/Bitbucket).
 */
export function useCodeHost(projectId: string | null): CodeHostInfo {
  const [provider, setProvider] = useState<CodeHostProvider | null>(null);
  const [providers, setProviders] = useState<CodeHostProviderStatus[]>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    if (!projectId) {
      setProvider(null);
      setProviders(EMPTY);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchCodeHostState(projectId)
      .then((state) => {
        if (cancelled) return;
        setProvider(state.active);
        setProviders(state.providers);
      })
      .catch(() => {
        if (cancelled) return;
        setProvider(null);
        setProviders(EMPTY);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, tick]);

  return {
    provider,
    label: codeHostLabel(provider),
    requestKind: provider === "gitlab" ? "MR" : "PR",
    providers,
    loading,
    reload,
  };
}
