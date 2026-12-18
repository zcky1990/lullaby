/**
 * NEXT-18: parser SSE untuk stream interview Doc Studio.
 *
 * Pure (string → objek) supaya bisa dites tanpa jaringan; `doc-studio-api.ts`
 * yang mengurus `fetch` + pembacaan body.
 */

export interface DocStudioSseMessage {
  /** Nama event (`delta`, `done`, `error`, atau `message` bila tidak disebut). */
  event: string;
  /** Payload JSON (null bila tidak bisa di-parse). */
  data: unknown;
}

export interface DocStudioSseReadResult {
  messages: DocStudioSseMessage[];
  /** Sisa buffer yang belum membentuk blok event utuh. */
  rest: string;
}

/** Ambil blok event SSE yang sudah lengkap dari buffer. */
export function readDocStudioSse(buffer: string): DocStudioSseReadResult {
  const messages: DocStudioSseMessage[] = [];
  let rest = buffer.replace(/\r\n/g, "\n");
  while (true) {
    const index = rest.indexOf("\n\n");
    if (index < 0) break;
    const block = rest.slice(0, index);
    rest = rest.slice(index + 2);

    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) continue;
    let data: unknown = null;
    try {
      data = JSON.parse(dataLines.join("\n"));
    } catch {
      data = null;
    }
    messages.push({ event, data });
  }
  return { messages, rest };
}

/** Potongan teks dari event `delta` (`null` bila event lain/bukan teks). */
export function deltaFromSse(message: DocStudioSseMessage): string | null {
  if (message.event !== "delta") return null;
  const delta = (message.data as { delta?: unknown } | null)?.delta;
  return typeof delta === "string" ? delta : null;
}

/** Kode error dari event `error` (`null` bila bukan error). */
export function errorFromSse(message: DocStudioSseMessage): string | null {
  if (message.event !== "error") return null;
  const error = (message.data as { error?: unknown } | null)?.error;
  return typeof error === "string" && error ? error : "stream_failed";
}
