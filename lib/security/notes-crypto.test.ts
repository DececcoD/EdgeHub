import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NotesKeyMissingError, decryptNote, encryptNote } from "./notes-crypto";

const original = process.env.NOTES_ENCRYPTION_KEY;
const newKey = () => randomBytes(32).toString("base64");

beforeEach(() => {
  process.env.NOTES_ENCRYPTION_KEY = newKey();
});
afterEach(() => {
  if (original === undefined) delete process.env.NOTES_ENCRYPTION_KEY;
  else process.env.NOTES_ENCRYPTION_KEY = original;
});

describe("notes encryption at rest (sprint stage 6)", () => {
  it("round-trips, including non-ASCII text", () => {
    const note = "Took the Celtics -3.5 after the injury news 🏀 — sized down";
    const stored = encryptNote(note)!;
    expect(stored.startsWith("v1:")).toBe(true);
    expect(stored).not.toContain("Celtics");
    expect(decryptNote(stored)).toBe(note);
  });

  it("uses a fresh IV every time, so equal notes don't look equal in the database", () => {
    expect(encryptNote("same")).not.toBe(encryptNote("same"));
  });

  it("stores nothing for an empty or missing note", () => {
    expect(encryptNote("")).toBeNull();
    expect(encryptNote(undefined)).toBeNull();
    expect(encryptNote(null)).toBeNull();
    expect(decryptNote(null)).toBeUndefined();
  });

  it("refuses to save a note without a key - never falls back to plain text", () => {
    delete process.env.NOTES_ENCRYPTION_KEY;
    expect(() => encryptNote("secret")).toThrow(NotesKeyMissingError);
    expect(encryptNote("")).toBeNull(); // no note, no key needed
  });

  it("rejects a key that isn't 32 bytes", () => {
    process.env.NOTES_ENCRYPTION_KEY = Buffer.from("short").toString("base64");
    expect(() => encryptNote("x")).toThrow(/32 bytes/);
  });

  it("a wrong key or tampered value reads back as absent (with a reason), never as garbage", () => {
    const stored = encryptNote("private")!;
    const reasons: string[] = [];

    process.env.NOTES_ENCRYPTION_KEY = newKey();
    expect(decryptNote(stored, (r) => reasons.push(r))).toBeUndefined();

    const [v, iv, tag, data] = stored.split(":");
    const flipped = Buffer.from(data!, "base64");
    flipped[0] = flipped[0]! ^ 0xff;
    expect(decryptNote([v, iv, tag, flipped.toString("base64")].join(":"), (r) => reasons.push(r))).toBeUndefined();
    expect(decryptNote("plain text from somewhere", (r) => reasons.push(r))).toBeUndefined();
    expect(reasons).toHaveLength(3);
  });
});
