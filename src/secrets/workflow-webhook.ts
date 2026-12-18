/**
 * NEXT-11: secret token webhook per workflow disimpan terenkripsi (envelope
 * `enc:v1:` AES-GCM) lewat `src/secrets/` — kunci master tetap milik
 * `master-key.ts`, jadi tabel SQLite hanya memuat ciphertext. Modul ini sengaja
 * tidak menyentuh SQLite supaya bisa dipakai unit test tanpa bootstrap.
 */
import { decryptString, encryptString, isEncryptedSecret } from "./crypto.ts";
import { getMasterKeyBytes } from "./master-key.ts";

/**
 * Enkripsi token untuk disimpan. Bila master key tidak tersedia (mis. test
 * tanpa `appDataDir`), nilai dikembalikan apa adanya supaya webhook tetap
 * berfungsi — `decryptWebhookSecret` menerima keduanya.
 */
export async function encryptWebhookSecret(secret: string): Promise<string> {
  if (!secret || isEncryptedSecret(secret)) return secret;
  try {
    return await encryptString(secret, await getMasterKeyBytes());
  } catch {
    return secret;
  }
}

export async function decryptWebhookSecret(stored: string): Promise<string> {
  if (!stored || !isEncryptedSecret(stored)) return stored;
  return await decryptString(stored, await getMasterKeyBytes());
}
