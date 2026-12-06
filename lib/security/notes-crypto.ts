/**
 * Encryption at rest for free-text notes on tracked bets and prediction
 * positions (`bet_entries.notesEncrypted`, `prediction_positions.notesEncrypted`).
 * The column name always promised this; nothing implemented it until the
 * tracker was persisted to Postgres (sprint stage 6). Numbers such as the
 * bankroll stay plain columns (DECISIONS.md item 6): only freeform text a
 * user may put anything into is encrypted.
 *
 * AES-256-GCM with a random 96-bit IV per value; the auth tag makes any
 * tampering or wrong key fail loudly instead of returning garbage.
 * Stored form: "v1:<iv>:<tag>:<ciphertext>", each part base64.
 *
 * NOTES_ENCRYPTION_KEY: 32 bytes, base64 (`openssl rand -base64 32`).
 * Without it, saving a non-empty note is refused - never stored in plain
 * text. Losing the key makes existing notes unreadable (they read back as
 * absent, with a logged warning); the rest of the bet is unaffected.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const PREFIX = "v1";

export class NotesKeyMissingError extends Error {
  constructor() {
    super("NOTES_ENCRYPTION_KEY is not set, so notes cannot be saved (they are never stored unencrypted). See .env.example.");
    this.name = "NotesKeyMissingError";
  }
}

function loadKey(): Buffer | null {
  const raw = process.env.NOTES_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("NOTES_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32).");
  return key;
}

/** null/empty note -> null (nothing stored). Throws NotesKeyMissingError if there is text but no key. */
export function encryptNote(note: string | null | undefined): string | null {
  if (note === null || note === undefined || note === "") return null;
  const key = loadKey();
  if (!key) throw new NotesKeyMissingError();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(note, "utf8"), cipher.final()]);
  return [PREFIX, iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(":");
}

/**
 * Stored value -> note text. Returns undefined (never throws) when there is
 * nothing stored or the value can't be decrypted with the current key, and
 * reports why through `onError` so the caller can log it.
 */
export function decryptNote(stored: string | null | undefined, onError?: (reason: string) => void): string | undefined {
  if (!stored) return undefined;
  try {
    const [version, iv, tag, data] = stored.split(":");
    if (version !== PREFIX || !iv || !tag || data === undefined) throw new Error("unrecognised format");
    const key = loadKey();
    if (!key) throw new Error("NOTES_ENCRYPTION_KEY is not set");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch (error) {
    onError?.(error instanceof Error ? error.message : String(error));
    return undefined;
  }
}
