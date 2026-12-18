import { publish } from "../bus.ts";
import { safeParse } from "./llm.ts";
import { journalStep } from "./journal.ts";
import { pushRunStep } from "./run-stream.ts";
import type { ChatStep, Run, ToolCall } from "./types.ts";

/**
 * Pancarkan satu langkah agent.
 *
 * Urutannya penting: langkah **selalu** masuk ring buffer run dulu
 * (`pushRunStep`), lalu dikirim ke klien yang sedang menempel. Kalau window
 * ditutup / webview reload, `run.emit` tidak melakukan apa-apa lagi tetapi
 * langkahnya tetap tersimpan sehingga UI bisa reattach dengan `fromSeq`.
 */
export function emitChatStep(run: Run, step: Omit<ChatStep, "ts"> & { ts?: number }): void {
  const event = pushRunStep(run, step);
  // BG-6: setiap frame langkah juga masuk journal (`chat_run_steps`) supaya
  // riwayat langkah selamat dari crash dan bisa diputar ulang saat resume.
  journalStep(run, event);
  if (run.emit) {
    try {
      run.emit(event);
      return;
    } catch {
      // stream closed; fall back to the event bus
    }
  }
  publish({ type: "chat.step", payload: event });
}

export function describeToolCall(call: ToolCall): string {
  const args = safeParse(call.arguments);
  const path = typeof args.path === "string" ? args.path : "";
  switch (call.name) {
    case "list_files":
      return path ? `Melihat folder ${path}` : "Melihat isi workspace";
    case "read_file":
      return path ? `Membaca ${path}` : "Membaca file";
    case "write_file":
      return path ? `Menulis ${path}` : "Menulis file";
    case "list_documents":
      return "Mengambil daftar dokumen";
    case "get_document":
      return "Membaca dokumen";
    case "create_document":
      return "Membuat dokumen";
    case "update_document":
      return "Memperbarui dokumen";
    case "sync_document":
      return "Sinkronisasi dokumen";
    case "list_tickets":
      return "Mengambil daftar tiket";
    case "get_ticket":
      return "Membaca tiket";
    case "create_ticket":
      return "Membuat tiket";
    case "update_ticket":
      return "Memperbarui tiket";
    case "delete_ticket":
      return "Menghapus tiket";
    case "sync_ticket":
      return "Sinkronisasi tiket";
    case "transition_ticket":
      return "Mengubah status tiket";
    case "list_api_collections":
      return "Melihat collection API";
    case "get_api_collection":
      return "Membaca collection API";
    case "create_api_request":
      return "Menambah sample request API";
    case "update_api_request":
      return "Memperbarui sample request API";
    case "list_terminals":
      return "Melihat sesi terminal";
    case "read_terminal": {
      const session = typeof args.session === "string" ? args.session.trim() : "";
      return session ? `Membaca terminal ${session.slice(0, 8)}` : "Membaca output terminal";
    }
    case "write_terminal": {
      // Sengaja tidak menampilkan isi perintah: bisa berisi token/secret.
      const submit = args.submit !== false;
      return submit ? "Menjalankan perintah di terminal" : "Mengetik ke terminal";
    }
    case "run_terminal_command": {
      // Isi perintah tidak ditampilkan di judul langkah (bisa memuat token);
      // detail terpotong tetap terlihat di panel langkah bila perlu.
      const command = typeof args.command === "string"
        ? args.command.replace(/\s+/g, " ").trim()
        : "";
      if (!command) return "Menjalankan perintah di isolate terminal";
      return `Isolate: ${command.length > 48 ? `${command.slice(0, 48)}…` : command}`;
    }
    case "use_skill":
      return typeof args.name === "string" ? `Memuat skill ${args.name}` : "Memuat skill";
    case "list_mcp_tools":
      return typeof args.server === "string" && args.server.trim()
        ? `Melihat tool MCP (${args.server})`
        : "Melihat daftar tool MCP";
    case "call_mcp_tool": {
      const server = typeof args.server === "string" ? args.server : "";
      const tool = typeof args.tool === "string"
        ? args.tool
        : typeof args.name === "string"
        ? args.name
        : "";
      if (server && tool) return `MCP ${server}/${tool}`;
      if (tool) return `Menjalankan MCP ${tool}`;
      return "Menjalankan tool MCP";
    }
    case "spawn_agent": {
      const prompt = typeof args.prompt === "string" ? args.prompt.replace(/\s+/g, " ") : "";
      if (!prompt) return "Menjalankan subagent";
      return prompt.length > 60 ? `Subagent: ${prompt.slice(0, 60)}…` : `Subagent: ${prompt}`;
    }
    case "find_files": {
      const glob = typeof args.glob === "string" ? args.glob.trim() : "";
      return glob ? `Mencari file ${glob}` : "Mencari file";
    }
    case "search_files": {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      return query ? `Mencari teks "${query.slice(0, 40)}"` : "Mencari teks";
    }
    case "edit_file":
      return path ? `Mengedit ${path}` : "Mengedit file";
    case "delete_file":
      return path ? `Menghapus ${path}` : "Menghapus file";
    case "git_status":
      return "Melihat status git";
    case "git_diff": {
      const staged = args.staged === true;
      if (!path) return staged ? "Melihat diff git (staged)" : "Melihat diff git";
      return `Melihat diff git ${path}${staged ? " (staged)" : ""}`;
    }
    case "git_log":
      return "Melihat riwayat commit";
    default:
      return call.name.startsWith("mcp_") ? `Menjalankan tool MCP ${call.name}` : call.name;
  }
}

export function summarizeToolResult(result: string): string {
  const text = result.replace(/\s+/g, " ").trim();
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
