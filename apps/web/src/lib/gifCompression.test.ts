import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const encodeMock = vi.fn();
const decodeMock = vi.fn();
const decodeFramesMock = vi.fn();

vi.mock("modern-gif", () => ({
  decode: (...args: unknown[]) => decodeMock(...args),
  decodeFrames: (...args: unknown[]) => decodeFramesMock(...args),
  encode: (...args: unknown[]) => encodeMock(...args),
}));

import { compressAnimatedGifBuffer } from "./gifCompressionCore";
import { MAX_COMPRESSIBLE_SOURCE_BYTES } from "./imageCompression";

const originalOffscreenCanvas = globalThis.OffscreenCanvas;

function makeGifBuffer(sizeBytes: number): ArrayBuffer {
  return new Uint8Array(sizeBytes).fill(1).buffer;
}

function stubCanvas() {
  vi.stubGlobal(
    "ImageData",
    class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight: number, height?: number) {
        if (typeof dataOrWidth === "number") {
          this.width = dataOrWidth;
          this.height = widthOrHeight;
          this.data = new Uint8ClampedArray(this.width * this.height * 4);
          return;
        }
        this.data = dataOrWidth;
        this.width = widthOrHeight;
        this.height = height ?? 0;
      }
    },
  );
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext() {
        return {
          putImageData: vi.fn(),
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          getImageData: vi.fn((_: number, __: number, width: number, height: number) => ({
            data: new Uint8ClampedArray(width * height * 4),
            width,
            height,
          })),
        };
      }
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.OffscreenCanvas = originalOffscreenCanvas;
  encodeMock.mockReset();
  decodeMock.mockReset();
  decodeFramesMock.mockReset();
});

describe("compressAnimatedGifBuffer", () => {
  it("passes small gifs through without decoding", async () => {
    const source = makeGifBuffer(1024);
    const result = await compressAnimatedGifBuffer(source, 2 * 1024 * 1024);

    expect(result.ok).toBe(true);
    expect(result.ok && result.buffer.byteLength).toBe(1024);
    expect(decodeMock).not.toHaveBeenCalled();
  });

  it("refuses sources above the decode-safety ceiling", async () => {
    const result = await compressAnimatedGifBuffer(
      makeGifBuffer(MAX_COMPRESSIBLE_SOURCE_BYTES + 1),
      2 * 1024 * 1024,
    );

    expect(result).toEqual({ ok: false, reason: "too-large" });
    expect(decodeMock).not.toHaveBeenCalled();
  });

  it("re-encodes an oversized gif into a smaller buffer", async () => {
    stubCanvas();
    decodeMock.mockReturnValue({
      width: 800,
      height: 600,
      looped: true,
      loopCount: 0,
    });
    decodeFramesMock.mockReturnValue([
      {
        width: 800,
        height: 600,
        delay: 100,
        data: new Uint8ClampedArray(800 * 600 * 4),
      },
      {
        width: 800,
        height: 600,
        delay: 100,
        data: new Uint8ClampedArray(800 * 600 * 4),
      },
    ]);
    encodeMock.mockResolvedValue(new Uint8Array(40_000).buffer);

    const result = await compressAnimatedGifBuffer(makeGifBuffer(3_000_000), 2 * 1024 * 1024, {
      maxDimension: 512,
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.buffer.byteLength).toBe(40_000);
    expect(encodeMock).toHaveBeenCalled();
    const firstEncode = encodeMock.mock.calls[0]?.[0] as {
      width: number;
      height: number;
      frames: unknown[];
    };
    expect(firstEncode.width).toBeLessThanOrEqual(512);
    expect(firstEncode.height).toBeLessThanOrEqual(512);
    expect(firstEncode.frames).toHaveLength(2);
  });

  it("reports unreadable when gif decoding fails", async () => {
    stubCanvas();
    decodeMock.mockImplementation(() => {
      throw new Error("bad gif");
    });

    const result = await compressAnimatedGifBuffer(makeGifBuffer(3_000_000), 2 * 1024 * 1024);

    expect(result).toEqual({ ok: false, reason: "unreadable" });
  });

  it("reports too-large when no encoding fits the budget", async () => {
    stubCanvas();
    decodeMock.mockReturnValue({
      width: 200,
      height: 200,
      looped: true,
    });
    decodeFramesMock.mockReturnValue([
      {
        width: 200,
        height: 200,
        delay: 100,
        data: new Uint8ClampedArray(200 * 200 * 4),
      },
    ]);
    encodeMock.mockResolvedValue(new Uint8Array(3_000_000).buffer);

    const result = await compressAnimatedGifBuffer(makeGifBuffer(4_000_000), 2 * 1024 * 1024);

    expect(result).toEqual({ ok: false, reason: "too-large" });
  });
});
