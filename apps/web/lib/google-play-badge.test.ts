import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { GOOGLE_PLAY_BADGE_SHA256, GOOGLE_PLAY_BADGE_SRC } from "@/lib/google-play-badge";

describe("Google Play badge", () => {
  it("is Google's unmodified 646x250 PNG", () => {
    const prefix = "data:image/png;base64,";
    expect(GOOGLE_PLAY_BADGE_SRC.startsWith(prefix)).toBe(true);
    const bytes = Buffer.from(GOOGLE_PLAY_BADGE_SRC.slice(prefix.length), "base64");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(GOOGLE_PLAY_BADGE_SHA256);
    expect(GOOGLE_PLAY_BADGE_SHA256).toBe("f72611e2df8e88204009fd896d05d5e8e83c77009c63943bbffa169559934849");
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // IHDR width and height, big-endian, right after the signature and chunk header.
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([646, 250]);
  });
});
