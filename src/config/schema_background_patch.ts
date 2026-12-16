import { z } from "zod";
import { ChatToolsSettingsInput } from "./schema.ts";

/**
 * Mode "tutup window saat run chat masih berjalan" (BG-2).
 *
 * - `off`        — menutup window = keluar (run ikut mati),
 * - `park`       — REL-3: window di-minimize/hide, proses hidup,
 * - `background` — window disembunyikan ke tray, proses hidup.
 */
export const ChatBackgroundModeInput = z.enum(["off", "park", "background"]);
export type ChatBackgroundModeInput = z.infer<typeof ChatBackgroundModeInput>;

/**
 * Payload `PUT /api/settings/chat-tools` + field `chatBackgroundMode`.
 *
 * Dipisah dari `schema.ts` (pola yang sama dengan `schema_prompts_patch.ts`)
 * supaya penambahan mode background tidak menyentuh skema chat-tools yang sudah
 * dipakai di banyak tempat.
 */
export const ChatToolsSettingsPatchInput = ChatToolsSettingsInput.extend({
  chatBackgroundMode: ChatBackgroundModeInput.optional(),
});
export type ChatToolsSettingsPatchInput = z.infer<typeof ChatToolsSettingsPatchInput>;
