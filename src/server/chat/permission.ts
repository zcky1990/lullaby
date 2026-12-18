/**
 * Permintaan izin per tool call di chat (dipisah dari `agent.ts` supaya bisa
 * dipakai tool lain — mis. `run_terminal_command` — tanpa import melingkar).
 *
 * Alurnya: satu langkah `kind: "permission"` dipancarkan ke stream chat, lalu
 * `run.pendingPermission` ditunggu sampai UI menjawab `POST /api/chat/tool-permission`
 * (`once` / `always` / `deny`), run dibatalkan, atau timeout.
 */
import { emitChatStep } from "./steps.ts";
import type { Run, ToolPermissionDecision } from "./types.ts";

/** Batas menunggu jawaban pengguna sebelum dianggap menolak (10 menit). */
export const PERMISSION_TIMEOUT_MS = 10 * 60_000;

export interface ToolPermissionRequest {
  id: string;
  decision: ToolPermissionDecision;
}

export function requestToolPermission(
  run: Run,
  toolName: string,
  label: string,
): Promise<ToolPermissionRequest> {
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    function settle(decision: ToolPermissionDecision) {
      clearTimeout(timer);
      if (run.pendingPermission?.id === id) run.pendingPermission = undefined;
      resolve({ id, decision });
    }
    const timer = setTimeout(() => settle("deny"), PERMISSION_TIMEOUT_MS);
    run.pendingPermission = { id, toolName, resolve: settle };
    emitChatStep(run, {
      id,
      kind: "permission",
      status: "running",
      title: `Butuh izin: ${label}`,
      detail: "Pilih Allow once, Always allow, atau No.",
      toolName,
    });
  });
}
