/**
 * NEXT-18: parser SSE untuk streaming LLM (OpenAI-compatible & Anthropic).
 *
 * Dipisah dari `llm.ts` supaya bisa dites tanpa jaringan: modul ini murni
 * (string masuk → string keluar), sementara `llm.ts` hanya mengurus fetch dan
 * pembacaan body.
 */

export type LlmStreamKind = "openai" | "anthropic";

export interface SseEventsResult {
  /** Payload `data:` (satu per event) yang sudah lengkap. */
  events: string[];
  /** Sisa buffer yang belum membentuk event utuh. */
  rest: string;
}

/**
 * Ambil blok event SSE yang sudah lengkap dari buffer.
 *
 * Blok dipisah baris kosong; beberapa baris `data:` dalam satu blok digabung
 * dengan `\n` (aturan SSE). `\r\n` dinormalkan lebih dulu.
 */
export function readSseEvents(buffer: string): SseEventsResult {
  const events: string[] = [];
  let rest = buffer.replace(/\r\n/g, "\n");
  while (true) {
    const index = rest.indexOf("\n\n");
    if (index < 0) break;
    const block = rest.slice(0, index);
    rest = rest.slice(index + 2);
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (data) events.push(data);
  }
  return { events, rest };
}

export interface StreamDelta {
  /** Potongan teks (bisa kosong untuk event metadata/akhir). */
  delta: string;
  /** true = stream selesai (`[DONE]` / `message_stop`). */
  done: boolean;
}

const EMPTY: StreamDelta = { delta: "", done: false };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** Ambil potongan teks dari satu payload `data:` sesuai gaya provider. */
export function extractStreamDelta(kind: LlmStreamKind, data: string): StreamDelta {
  const payload = data.trim();
  if (!payload) return EMPTY;
  if (payload === "[DONE]") return { delta: "", done: true };

  let parsed: Record<string, unknown>;
  try {
    parsed = asRecord(JSON.parse(payload));
  } catch {
    return EMPTY;
  }

  if (kind === "anthropic") {
    if (parsed.type === "message_stop") return { delta: "", done: true };
    if (parsed.type === "content_block_delta") {
      const text = asRecord(parsed.delta).text;
      return { delta: typeof text === "string" ? text : "", done: false };
    }
    return EMPTY;
  }

  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  const first = asRecord(choices[0]);
  const delta = asRecord(first.delta).content;
  return { delta: typeof delta === "string" ? delta : "", done: false };
}
