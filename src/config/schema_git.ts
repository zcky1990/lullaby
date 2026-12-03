import { z } from "zod";

/**
 * Input partial staging (SourceTree-style): patch unified diff untuk satu file
 * di-`git apply` ke index (`cached`) atau ke working tree (`reverse`).
 * Path wajib satu file dan sudah di-guard di server (`patchScopeError`).
 */
export const GitApplyPatchInput = z.object({
  path: z.string().trim().min(1).max(1000),
  patch: z.string().min(1).max(400_000),
  cached: z.boolean().optional().default(false),
  reverse: z.boolean().optional().default(false),
});
export type GitApplyPatchInput = z.infer<typeof GitApplyPatchInput>;
