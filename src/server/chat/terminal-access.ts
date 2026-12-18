/**
 * Gerbang izin akses terminal per chat session (LOCAL-976767 + LOCAL-9E4116).
 *
 * Aturannya:
 * - keputusan tersimpan `allow` → perintah boleh jalan tanpa bertanya lagi.
 * - keputusan tersimpan `not-allow` → perintah ditolak; AI diberi tahu alasannya
 *   (termasuk kasus "sempat di-allow lalu di-revoke").
 * - belum ada keputusan → tanya pengguna lewat prompt izin chat; jawabannya
 *   langsung disimpan sebagai keputusan sesi (`allow` / `not-allow`).
 * - tidak ada kanal prompt (mis. run headless tanpa UI) → tolak dengan alasan
 *   jelas, tanpa menyimpan keputusan apa pun.
 *
 * Modul ini murni (tanpa DB/UI) supaya gate-nya bisa diuji unit; pemanggil
 * menyuntik `read`, `write`, dan `prompt`.
 */
import type { ChatTerminalAccessDecision } from "../../db/chat-terminal.ts";

export interface TerminalAccessGateDeps {
  sessionId: string;
  /** Keputusan tersimpan untuk sesi ini (`null` = belum pernah diputuskan). */
  read: (sessionId: string) => Promise<ChatTerminalAccessDecision | null>;
  /** Simpan keputusan sesi + audit. */
  write: (
    sessionId: string,
    decision: ChatTerminalAccessDecision,
    reason: string,
  ) => Promise<void>;
  /** Kanal prompt izin; `null` = tidak ada UI yang bisa ditanya. */
  prompt: ((label: string) => Promise<"allow" | "deny">) | null;
  /** Label prompt (biasanya berisi perintah yang diminta). */
  label?: string;
}

export interface TerminalAccessGateResult {
  allowed: boolean;
  /** Keputusan yang berlaku sekarang (`null` bila tidak ada kanal & belum ada keputusan). */
  decision: ChatTerminalAccessDecision | null;
  /** true = pengguna baru saja menjawab prompt pada panggilan ini. */
  prompted: boolean;
  source: "stored-allow" | "stored-deny" | "prompt-allow" | "prompt-deny" | "no-channel";
  /** Pesan siap kirim ke AI / pengguna (tanpa prefix `Error:`). */
  message: string;
}

function allowMessage(source: TerminalAccessGateResult["source"], prompted: boolean): string {
  if (prompted) return "Pengguna mengizinkan akses terminal untuk sesi chat ini.";
  return source === "stored-allow"
    ? "Akses terminal untuk sesi chat ini sudah diizinkan."
    : "Akses terminal diberikan.";
}

export async function ensureTerminalAccess(
  deps: TerminalAccessGateDeps,
): Promise<TerminalAccessGateResult> {
  const stored = await deps.read(deps.sessionId);

  if (stored === "allow") {
    return {
      allowed: true,
      decision: "allow",
      prompted: false,
      source: "stored-allow",
      message: allowMessage("stored-allow", false),
    };
  }

  if (stored === "not-allow") {
    return {
      allowed: false,
      decision: "not-allow",
      prompted: false,
      source: "stored-deny",
      message: "Akses terminal untuk sesi chat ini ditolak (not-allow). " +
        "Perintah tidak dijalankan. Pengguna bisa mengubahnya di pengaturan akses terminal sesi ini.",
    };
  }

  if (!deps.prompt) {
    return {
      allowed: false,
      decision: null,
      prompted: false,
      source: "no-channel",
      message: "Akses terminal belum diberikan dan tidak ada UI untuk meminta izin " +
        "(run tanpa pengguna). Perintah tidak dijalankan; minta pengguna mengizinkan " +
        "akses terminal sesi ini lebih dulu.",
    };
  }

  const label = deps.label?.trim() ||
    "AI ingin menjalankan perintah di isolate terminal sesi chat ini";
  const answer = await deps.prompt(label);

  if (answer === "allow") {
    await deps.write(deps.sessionId, "allow", "Diizinkan lewat prompt chat");
    return {
      allowed: true,
      decision: "allow",
      prompted: true,
      source: "prompt-allow",
      message: allowMessage("prompt-allow", true),
    };
  }

  await deps.write(deps.sessionId, "not-allow", "Ditolak lewat prompt chat");
  return {
    allowed: false,
    decision: "not-allow",
    prompted: true,
    source: "prompt-deny",
    message: "Pengguna menolak akses terminal untuk sesi chat ini (not-allow). " +
      "Perintah tidak dijalankan.",
  };
}
