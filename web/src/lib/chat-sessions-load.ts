/**
 * Guard respons daftar/detail sesi chat agar tidak menimpa state project lain
 * saat user berganti project sementara request masih jalan.
 */
export function shouldApplyChatSessionLoad(
  requestedProjectId: string,
  currentProjectId: string | null | undefined,
  cancelled = false,
): boolean {
  if (cancelled) return false;
  if (!currentProjectId) return false;
  return currentProjectId === requestedProjectId;
}
