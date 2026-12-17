import { NDKEvent, NDKPrivateKeySigner, type NDKSigner } from "@nostr-dev-kit/ndk";
import { verifyEvent } from "nostr-tools/pure";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishAction } from "./schema.js";

const { ndk, ensureConnected } = vi.hoisted(() => ({
  ndk: { signer: undefined as NDKSigner | undefined },
  ensureConnected: vi.fn<() => Promise<void>>(),
}));
vi.mock("./ndk.js", () => ({ getNDK: () => ndk, ensureConnected }));

const owner = new NDKPrivateKeySigner("01".padStart(64, "0"));
const other = new NDKPrivateKeySigner("02".padStart(64, "0"));
const action = { action: "ALLIANCE_SET", payload: { partners: ["c".repeat(64)] } };

beforeEach(() => {
  ndk.signer = owner;
  ensureConnected.mockReset().mockResolvedValue(undefined);
});

afterEach(() => vi.restoreAllMocks());

function mockPublish() {
  return vi.spyOn(NDKEvent.prototype, "publish").mockResolvedValue(new Set());
}

describe("owner-bound action publication", () => {
  it("never calls the new account's signer when the expected owner does not match", async () => {
    ndk.signer = other;
    const sign = vi.spyOn(other, "sign");
    const publish = mockPublish();

    await expect(publishAction(action, 3, owner.pubkey)).rejects.toThrow("owner does not match");
    expect(sign).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("publishes a pre-signed, verifiable action for the matching owner", async () => {
    const publish = mockPublish();
    const event = await publishAction(action, 3, owner.pubkey);

    expect(publish).toHaveBeenCalledTimes(1);
    expect(event.pubkey).toBe(owner.pubkey);
    expect(verifyEvent({ ...event.rawEvent() } as Parameters<typeof verifyEvent>[0])).toBe(true);
    expect(JSON.parse(event.content)).toMatchObject(action);
  });

  it("does not sign if the active signer changed during connection", async () => {
    ensureConnected.mockImplementationOnce(async () => {
      ndk.signer = other;
    });
    const signOwner = vi.spyOn(owner, "sign");
    const signOther = vi.spyOn(other, "sign");
    const publish = mockPublish();

    await expect(publishAction(action, 3, owner.pubkey)).rejects.toThrow("signer changed");
    expect(signOwner).not.toHaveBeenCalled();
    expect(signOther).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("rejects a signature from another key even if the signer object is unchanged", async () => {
    vi.spyOn(owner, "sign").mockImplementationOnce((event) => other.sign(event));
    const publish = mockPublish();

    await expect(publishAction(action, 3, owner.pubkey)).rejects.toThrow(
      "signature does not match the owner",
    );
    expect(publish).not.toHaveBeenCalled();
  });

  it("does not publish after an account switch while awaiting a signature", async () => {
    const sign = owner.sign.bind(owner);
    vi.spyOn(owner, "sign").mockImplementationOnce(async (event) => {
      ndk.signer = other;
      return sign(event);
    });
    const publish = mockPublish();

    await expect(publishAction(action, 3, owner.pubkey)).rejects.toThrow("signer changed");
    expect(publish).not.toHaveBeenCalled();
  });
});
