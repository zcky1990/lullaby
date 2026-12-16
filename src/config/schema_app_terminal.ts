import { z } from "zod";

/**
 * Payload `PUT /api/settings/app-terminal`.
 *
 * Sakelar "terminal milik aplikasi": sesi terminal yang tidak terikat project
 * mana pun (cwd = direktori home pengguna). Dipisah ke berkas sendiri (pola
 * `schema_prompts_patch.ts`) supaya `TerminalSettingsInput` di `schema.ts`
 * tidak perlu diubah.
 */
export const AppTerminalSettingsInput = z.object({
  enabled: z.boolean(),
});
export type AppTerminalSettingsInput = z.infer<typeof AppTerminalSettingsInput>;
