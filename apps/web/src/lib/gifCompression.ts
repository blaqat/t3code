/**
 * Animated-GIF resize/compress for project icons.
 *
 * Heavy decode/resize/encode work runs in a dedicated Web Worker so picking a
 * large GIF cannot freeze the UI thread. Falls back to the same core on the
 * main thread only when workers are unavailable.
 */
import GifCompressionWorker from "./gifCompression.worker.ts?worker";
import {
  compressAnimatedGifBuffer,
  type GifCompressionFailureReason,
  type GifCompressionWorkerRequest,
  type GifCompressionWorkerResponse,
} from "./gifCompressionCore";
import type { CompressImageFileResult } from "./imageCompression";
import { MAX_COMPRESSIBLE_SOURCE_BYTES } from "./imageCompression";

let nextRequestId = 1;

function toGifFile(buffer: ArrayBuffer, fileName: string): File {
  const baseName = fileName.replace(/\.[^.]+$/i, "");
  return new File([buffer], `${baseName || "icon"}.gif`, { type: "image/gif" });
}

function resultFromBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  recompressed: boolean,
): CompressImageFileResult {
  return {
    ok: true,
    file: toGifFile(buffer, fileName),
    recompressed,
  };
}

function failureResult(reason: GifCompressionFailureReason): CompressImageFileResult {
  return { ok: false, reason };
}

async function compressOnMainThread(
  buffer: ArrayBuffer,
  maxBytes: number,
  maxDimension: number | undefined,
  fileName: string,
  sourceByteLength: number,
): Promise<CompressImageFileResult> {
  const result = await compressAnimatedGifBuffer(buffer, maxBytes, {
    ...(maxDimension === undefined ? {} : { maxDimension }),
  });
  if (!result.ok) {
    return failureResult(result.reason);
  }
  return resultFromBuffer(result.buffer, fileName, result.buffer.byteLength !== sourceByteLength);
}

function compressInWorker(
  buffer: ArrayBuffer,
  maxBytes: number,
  maxDimension: number | undefined,
  fileName: string,
  sourceByteLength: number,
): Promise<CompressImageFileResult> {
  return new Promise((resolve) => {
    let settled = false;
    const requestId = nextRequestId++;
    let worker: Worker;
    try {
      worker = new GifCompressionWorker();
    } catch {
      void compressOnMainThread(buffer, maxBytes, maxDimension, fileName, sourceByteLength).then(
        resolve,
      );
      return;
    }

    const finish = (result: CompressImageFileResult) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      resolve(result);
    };

    worker.onmessage = (event: MessageEvent<GifCompressionWorkerResponse>) => {
      const response = event.data;
      if (response.requestId !== requestId) return;
      if (!response.ok) {
        finish(failureResult(response.reason));
        return;
      }
      finish(
        resultFromBuffer(
          response.buffer,
          fileName,
          response.buffer.byteLength !== sourceByteLength,
        ),
      );
    };
    // Keep a main-thread copy for fallback; the worker receives a transferred
    // clone so a worker crash cannot leave us with a detached ArrayBuffer.
    const workerBuffer = buffer.slice(0);
    worker.onerror = () => {
      void compressOnMainThread(buffer, maxBytes, maxDimension, fileName, sourceByteLength)
        .then(finish)
        .catch(() => finish(failureResult("unreadable")));
    };

    const request: GifCompressionWorkerRequest = {
      requestId,
      buffer: workerBuffer,
      maxBytes,
      ...(maxDimension === undefined ? {} : { maxDimension }),
    };
    try {
      worker.postMessage(request, [workerBuffer]);
    } catch {
      worker.terminate();
      void compressOnMainThread(buffer, maxBytes, maxDimension, fileName, sourceByteLength).then(
        finish,
      );
    }
  });
}

/**
 * Shrinks an animated GIF until it fits `maxBytes`, preserving animation.
 * Files already within the limit pass through untouched.
 */
export async function compressAnimatedGifToByteLimit(
  file: File,
  maxBytes: number,
  options?: { readonly maxDimension?: number },
): Promise<CompressImageFileResult> {
  if (file.size <= maxBytes) {
    return { ok: true, file, recompressed: false };
  }
  if (file.size > MAX_COMPRESSIBLE_SOURCE_BYTES) {
    return { ok: false, reason: "too-large" };
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, reason: "unreadable" };
  }

  if (typeof Worker === "undefined") {
    return compressOnMainThread(buffer, maxBytes, options?.maxDimension, file.name, file.size);
  }

  return compressInWorker(buffer, maxBytes, options?.maxDimension, file.name, file.size);
}
