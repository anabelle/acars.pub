import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxRecord } from "./db.js";
import { flushOutbox, OUTBOX_MAX_AGE_MS } from "./outbox.js";

const mocks = vi.hoisted(() => ({
  publishAction: vi.fn(),
  toArray: vi.fn<() => Promise<OutboxRecord[]>>(),
  deleteEntry: vi.fn<(id: number) => Promise<void>>(),
}));

vi.mock("@acars/nostr", () => ({ publishAction: mocks.publishAction }));
vi.mock("./db.js", () => ({
  db: { outbox: { toArray: mocks.toArray, delete: mocks.deleteEntry } },
}));

const ownerA = "a".repeat(64);
const ownerB = "b".repeat(64);
const partner = "c".repeat(64);

function entry(id: number, pubkey: string, createdAt = Date.now()): OutboxRecord {
  return {
    id,
    pubkey,
    seq: id,
    createdAt,
    action: { action: "ALLIANCE_SET", payload: { partners: [partner] } },
  };
}

let entries: OutboxRecord[];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("indexedDB", {});
  entries = [];
  mocks.toArray.mockImplementation(async () => [...entries]);
  mocks.deleteEntry.mockImplementation(async (id) => {
    entries = entries.filter((record) => record.id !== id);
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("outbox account ownership", () => {
  it("leaves the previous account's intent untouched and allows its owner to retry it", async () => {
    const a = entry(1, ownerA);
    const b = entry(2, ownerB);
    entries = [a, b];

    await flushOutbox(ownerB);
    expect(entries).toEqual([a]);
    expect(mocks.publishAction.mock.calls).toEqual([[b.action, b.seq, ownerB]]);

    await flushOutbox(ownerA);
    expect(mocks.publishAction).toHaveBeenLastCalledWith(a.action, a.seq, ownerA);
    expect(entries).toEqual([]);
  });

  it("expires only its own stale entries and retains entries when signing or publishing fails", async () => {
    const expired = Date.now() - OUTBOX_MAX_AGE_MS - 1;
    const foreign = entry(1, ownerA, expired);
    const stale = entry(2, ownerB, expired);
    const pending = entry(3, ownerB);
    entries = [foreign, stale, pending];
    mocks.publishAction.mockRejectedValueOnce(
      new Error("Action signer changed before publication"),
    );

    await flushOutbox(ownerB);
    expect(mocks.publishAction.mock.calls).toEqual([[pending.action, pending.seq, ownerB]]);
    expect(entries).toEqual([foreign, pending]);
  });
});
