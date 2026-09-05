import { describe, expect, it, vi } from "vite-plus/test";

const compressAnimatedGifToByteLimitMock = vi.fn();
const compressImageToByteLimitMock = vi.fn();

vi.mock("~/lib/gifCompression", () => ({
  compressAnimatedGifToByteLimit: (...args: unknown[]) =>
    compressAnimatedGifToByteLimitMock(...args),
}));
vi.mock("~/lib/imageCompression", () => ({
  compressImageToByteLimit: (...args: unknown[]) => compressImageToByteLimitMock(...args),
  MAX_COMPRESSIBLE_SOURCE_BYTES: 40 * 1024 * 1024,
}));

import { PROJECT_ICON_MAX_BYTES, PROJECT_ICON_MAX_DIMENSION } from "@t3tools/shared/projectFavicon";

import {
  fileToBase64,
  prepareProjectIconFile,
  resolveProjectIconMimeType,
} from "./projectIconUpload";

function makeFile(sizeBytes: number, name: string, type: string): File {
  return new File([new Uint8Array(sizeBytes)], name, { type });
}

describe("resolveProjectIconMimeType", () => {
  it("prefers the reported MIME type", () => {
    expect(resolveProjectIconMimeType({ name: "logo.bin", type: "image/GIF" })).toBe("image/gif");
  });

  it("falls back to the file extension when the type is unhelpful", () => {
    expect(
      resolveProjectIconMimeType({ name: "logo.JPEG", type: "application/octet-stream" }),
    ).toBe("image/jpeg");
    expect(resolveProjectIconMimeType({ name: "logo.webp", type: "" })).toBe("image/webp");
  });

  it("rejects types the server will not accept", () => {
    expect(resolveProjectIconMimeType({ name: "logo.bmp", type: "image/bmp" })).toBeNull();
    expect(resolveProjectIconMimeType({ name: "logo", type: "" })).toBeNull();
  });
});

describe("prepareProjectIconFile", () => {
  it("passes small supported files through untouched", async () => {
    const file = makeFile(64, "icon.png", "image/png");

    await expect(prepareProjectIconFile(file)).resolves.toEqual({
      ok: true,
      file,
      mimeType: "image/png",
      recompressed: false,
    });
    expect(compressImageToByteLimitMock).not.toHaveBeenCalled();
  });

  it("rejects unsupported picks before touching a codec", async () => {
    await expect(prepareProjectIconFile(makeFile(64, "icon.bmp", "image/bmp"))).resolves.toEqual({
      ok: false,
      reason: "unsupported",
    });
  });

  it("routes oversized animated GIFs through the GIF encoder", async () => {
    const source = makeFile(PROJECT_ICON_MAX_BYTES + 1, "icon.gif", "image/gif");
    const compressed = makeFile(128, "icon.gif", "image/gif");
    compressAnimatedGifToByteLimitMock.mockResolvedValueOnce({
      ok: true,
      file: compressed,
      recompressed: true,
    });

    await expect(prepareProjectIconFile(source)).resolves.toEqual({
      ok: true,
      file: compressed,
      mimeType: "image/gif",
      recompressed: true,
    });
    expect(compressAnimatedGifToByteLimitMock).toHaveBeenCalledWith(
      source,
      PROJECT_ICON_MAX_BYTES,
      { maxDimension: PROJECT_ICON_MAX_DIMENSION },
    );
  });

  it("routes oversized still images through the raster encoder", async () => {
    const source = makeFile(PROJECT_ICON_MAX_BYTES + 1, "icon.png", "image/png");
    compressImageToByteLimitMock.mockResolvedValueOnce({
      ok: true,
      file: makeFile(128, "icon.webp", "image/webp"),
      recompressed: true,
    });

    const result = await prepareProjectIconFile(source);

    expect(result).toMatchObject({ ok: true, mimeType: "image/webp", recompressed: true });
    expect(compressImageToByteLimitMock).toHaveBeenCalledWith(source, PROJECT_ICON_MAX_BYTES, {
      maxDimension: PROJECT_ICON_MAX_DIMENSION,
    });
  });

  it("reports a re-encode that lands on a type the server rejects", async () => {
    compressImageToByteLimitMock.mockResolvedValueOnce({
      ok: true,
      file: makeFile(128, "icon.bmp", "image/bmp"),
      recompressed: true,
    });

    await expect(
      prepareProjectIconFile(makeFile(PROJECT_ICON_MAX_BYTES + 1, "icon.png", "image/png")),
    ).resolves.toEqual({ ok: false, reason: "unreadable" });
  });
});

describe("fileToBase64", () => {
  it("encodes bytes without exceeding the argument-spread chunk size", async () => {
    const bytes = new Uint8Array(0x8000 + 5).fill(65);

    await expect(fileToBase64(new Blob([bytes]))).resolves.toBe(
      btoa(String.fromCharCode(...bytes.subarray(0, 0x8000)) + "AAAAA"),
    );
  });
});
