/**
 * NEXT-3 (LOCAL-6EBB0E) — sumber data untuk popover `@ Context Mention`.
 *
 * Modul ini hanya **mengumpulkan kandidat** (path file, judul dokumen, key
 * tiket, request Menu API, jumlah diagnostics) supaya popover bisa menampilkan
 * pilihan. Isi sebenarnya tetap di-resolve backend saat pesan dikirim
 * (`src/server/chat/mentions.ts`) — jadi tidak ada isi file/dokumen/tiket yang
 * dibaca di klien pada jalur ini.
 *
 * Kenapa tidak di `ChatSidebar`: guard VSX-2 melarang `ChatSidebar` menyentuh
 * `@/lib/problems` (store diagnostics tidak boleh memicu render transkrip).
 * Di sini `getProblems()` hanya dibaca sekali saat user memilih `@problems`
 * (bukan langganan `useSyncExternalStore`).
 */
import { api, type DocumentSource } from "@/lib/api";
import { apiClientApi } from "@/lib/api-collections";
import {
  apiOptions,
  categoryOptions,
  docOptions,
  fileOptions,
  gitOptions,
  problemsOptions,
  ticketOptions,
  type MentionApiRequestSource,
  type MentionDocSource,
  type MentionKind,
  type MentionOption,
  type MentionTicketSource,
} from "@/lib/context-mention";
import { getProblems } from "@/lib/problems";

export interface MentionProblemSnapshot {
  path: string;
  line: number;
  column: number;
  severity: string;
  message: string;
  source?: string;
}

export interface MentionSources {
  files: string[];
  docs: MentionDocSource[];
  tickets: MentionTicketSource[];
  api: MentionApiRequestSource[];
  problemCount: number;
}

export const EMPTY_MENTION_SOURCES: MentionSources = {
  files: [],
  docs: [],
  tickets: [],
  api: [],
  problemCount: 0,
};

const REMOTE_DOC_SOURCES: DocumentSource[] = ["docmost", "notion", "confluence"];
const MAX_API_COLLECTIONS = 5;

/** Opsi popover untuk kategori + query yang sedang aktif (murni). */
export function buildMentionOptions(
  kind: MentionKind | null,
  query: string,
  sources: MentionSources,
): MentionOption[] {
  if (!kind) return categoryOptions(query);
  switch (kind) {
    case "file":
      return fileOptions(sources.files, query);
    case "doc":
      return docOptions(sources.docs, query);
    case "ticket":
      return ticketOptions(sources.tickets, query);
    case "api":
      return apiOptions(sources.api, query);
    case "git":
      return gitOptions(query);
    case "problems":
      return problemsOptions(query, sources.problemCount);
    default:
      return [];
  }
}

/**
 * Snapshot diagnostics editor (error/warning saja) untuk `@problems`.
 * Payload ini ikut dikirim ke backend dan diformat di sana.
 */
export function collectProblemsSnapshot(): MentionProblemSnapshot[] {
  return getProblems()
    .filter((problem) => problem.severity === "error" || problem.severity === "warning")
    .map((problem) => ({
      path: problem.path,
      line: problem.line,
      column: problem.column,
      severity: problem.severity,
      message: problem.message,
      ...(problem.source ? { source: problem.source } : {}),
    }));
}

async function loadDocSources(projectId: string): Promise<MentionDocSource[]> {
  const out: MentionDocSource[] = [];
  const [localDocs, ...remoteDocs] = await Promise.all([
    api.listLocalDocuments(projectId).catch(() => null),
    ...REMOTE_DOC_SOURCES.map((source) =>
      api.listDocuments(projectId, undefined, source)
        .then((response) => ({ source, response }))
        .catch(() => null)
    ),
  ]);
  for (const doc of localDocs?.documents ?? []) {
    out.push({ title: doc.title || doc.path, path: doc.path, source: "local" });
  }
  for (const entry of remoteDocs) {
    if (!entry?.response?.configured) continue;
    for (const doc of entry.response.documents ?? []) {
      out.push({ title: doc.title || doc.id, id: doc.id, source: entry.source });
    }
  }
  return out;
}

async function loadTicketSources(projectId: string): Promise<MentionTicketSource[]> {
  const response = await api.listTickets(projectId).catch(() => null);
  return (response?.tickets ?? []).map((ticket) => ({
    key: ticket.key,
    summary: ticket.summary,
    status: ticket.status,
    source: ticket.source,
    localId: ticket.localId,
  }));
}

async function loadApiSources(projectId: string): Promise<MentionApiRequestSource[]> {
  const collections = await apiClientApi.listCollections(projectId).catch(() => []);
  const out: MentionApiRequestSource[] = [];
  for (const collection of collections.slice(0, MAX_API_COLLECTIONS)) {
    try {
      const detail = await apiClientApi.getCollection(projectId, collection.id);
      for (const request of detail.requests ?? []) {
        out.push({
          collection: collection.name,
          collectionSlug: collection.slug,
          slug: request.slug,
          name: request.name,
          method: request.method,
          url: request.url,
          folder: request.folder || undefined,
        });
      }
    } catch {
      // koleksi rusak / worktree hilang: lewati, mention tetap bisa diketik manual
    }
  }
  return out;
}

/**
 * Muat kandidat untuk satu kategori (dipanggil malas saat popover dibuka).
 * Semua kegagalan API ditelan → popover menampilkan daftar kosong, bukan error.
 */
export async function loadMentionSources(
  projectId: string,
  kind: MentionKind,
): Promise<Partial<MentionSources>> {
  switch (kind) {
    case "file": {
      const index = await api.listFileIndex(projectId).catch(() => null);
      return { files: index?.files ?? [] };
    }
    case "doc":
      return { docs: await loadDocSources(projectId) };
    case "ticket":
      return { tickets: await loadTicketSources(projectId) };
    case "api":
      return { api: await loadApiSources(projectId) };
    case "problems":
      return { problemCount: collectProblemsSnapshot().length };
    default:
      return {};
  }
}
