/**
 * Animated-GIF resize/compress core (worker-safe).
 *
 * Runs entirely with OffscreenCanvas + modern-gif so it can execute inside a
 * Web Worker without touching the DOM or the main thread.
 */
import { decode, decodeFrames, encode } from "modern-gif";

import { MAX_COMPRESSIBLE_SOURCE_BYTES } from "./imageCompression";

const COLOR_STEPS = [255, 128, 64, 48] as const;
const SCALE_STEPS = [1, 0.75, 0.55, 0.4] as const;
const FRAME_STEPS = [1, 2, 3] as const;

export type GifCompressionFailureReason = "too-large" | "unreadable";

export type GifCompressionBufferResult =
  | { ok: true; buffer: ArrayBuffer }
  | { ok: false; reason: GifCompressionFailureReason };

export type GifCompressionWorkerRequest = {
  readonly requestId: number;
  readonly buffer: ArrayBuffer;
  readonly maxBytes: number;
  readonly maxDimension?: number;
};

export type GifCompressionWorkerResponse =
  | {
      readonly requestId: number;
      readonly ok: true;
      readonly buffer: ArrayBuffer;
    }
  | {
      readonly requestId: number;
      readonly ok: false;
      readonly reason: GifCompressionFailureReason;
    };

function createCanvas(
  width: number,
  height: number,
): {
  canvas: OffscreenCanvas;
  context: OffscreenCanvasRenderingContext2D;
} | null {
  if (typeof OffscreenCanvas !== "function") return null;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) return null;
  return { canvas, context };
}

function subsampleFrames<T extends { delay: number }>(frames: ReadonlyArray<T>, step: number): T[] {
  if (step <= 1 || frames.length <= 1) {
    return [...frames];
  }
  const sampled: T[] = [];
  for (let index = 0; index < frames.length; index += step) {
    let delay = frames[index]!.delay;
    for (let offset = 1; offset < step && index + offset < frames.length; offset += 1) {
      delay += frames[index + offset]!.delay;
    }
    sampled.push({ ...frames[index]!, delay });
  }
  return sampled;
}

function cloneClamped(data: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  const copy = new Uint8ClampedArray(data.length);
  copy.set(data);
  return copy;
}

function resizeFrame(
  frame: { width: number; height: number; delay: number; data: Uint8ClampedArray },
  width: number,
  height: number,
): { data: Uint8ClampedArray<ArrayBuffer>; delay: number } | null {
  const source = createCanvas(frame.width, frame.height);
  const target = createCanvas(width, height);
  if (!source || !target) return null;

  source.context.putImageData(
    new ImageData(cloneClamped(frame.data), frame.width, frame.height),
    0,
    0,
  );
  target.context.clearRect(0, 0, width, height);
  target.context.drawImage(source.canvas, 0, 0, width, height);
  const imageData = target.context.getImageData(0, 0, width, height);
  return { data: cloneClamped(imageData.data), delay: Math.max(1, frame.delay) };
}

/**
 * Shrinks an animated GIF buffer until it fits `maxBytes`, preserving animation.
 * Buffers already within the limit are returned as a copied ArrayBuffer.
 */
export async function compressAnimatedGifBuffer(
  source: ArrayBuffer,
  maxBytes: number,
  options?: { readonly maxDimension?: number },
): Promise<GifCompressionBufferResult> {
  if (source.byteLength <= maxBytes) {
    return { ok: true, buffer: source.slice(0) };
  }
  if (source.byteLength > MAX_COMPRESSIBLE_SOURCE_BYTES) {
    return { ok: false, reason: "too-large" };
  }
  if (typeof OffscreenCanvas !== "function") {
    return { ok: false, reason: "too-large" };
  }

  let gif;
  let sourceFrames;
  try {
    gif = decode(source);
    sourceFrames = decodeFrames(source, { gif });
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (sourceFrames.length === 0 || gif.width < 1 || gif.height < 1) {
    return { ok: false, reason: "unreadable" };
  }

  const maxDimension = options?.maxDimension ?? Math.max(gif.width, gif.height);
  const baseScale = Math.min(1, maxDimension / Math.max(gif.width, gif.height));
  let smallest: ArrayBuffer | null = null;

  for (const scaleStep of SCALE_STEPS) {
    const scale = baseScale * scaleStep;
    const width = Math.max(1, Math.round(gif.width * scale));
    const height = Math.max(1, Math.round(gif.height * scale));

    for (const frameStep of FRAME_STEPS) {
      const sampled = subsampleFrames(sourceFrames, frameStep);
      const resized: Array<{ data: Uint8ClampedArray<ArrayBuffer>; delay: number }> = [];
      for (const frame of sampled) {
        const next = resizeFrame(frame, width, height);
        if (!next) {
          return { ok: false, reason: "unreadable" };
        }
        resized.push(next);
      }

      for (const maxColors of COLOR_STEPS) {
        try {
          const outputBuffer = await encode({
            width,
            height,
            maxColors,
            looped: gif.looped ?? true,
            ...(gif.loopCount === undefined ? {} : { loopCount: gif.loopCount }),
            frames: resized.map((frame) => ({
              data: frame.data.buffer,
              delay: frame.delay,
            })),
          });
          if (smallest === null || outputBuffer.byteLength < smallest.byteLength) {
            smallest = outputBuffer;
          }
          if (outputBuffer.byteLength <= maxBytes) {
            return { ok: true, buffer: outputBuffer };
          }
        } catch {
          // Keep trying more aggressive settings.
        }
      }
    }
  }

  if (smallest && smallest.byteLength <= maxBytes) {
    return { ok: true, buffer: smallest };
  }

  return { ok: false, reason: "too-large" };
}
