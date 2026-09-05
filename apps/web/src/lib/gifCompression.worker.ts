/// <reference lib="webworker" />

import {
  compressAnimatedGifBuffer,
  type GifCompressionWorkerRequest,
  type GifCompressionWorkerResponse,
} from "./gifCompressionCore";

const workerScope = self as DedicatedWorkerGlobalScope;

workerScope.onmessage = (event: MessageEvent<GifCompressionWorkerRequest>) => {
  const request = event.data;
  void compressAnimatedGifBuffer(request.buffer, request.maxBytes, {
    ...(request.maxDimension === undefined ? {} : { maxDimension: request.maxDimension }),
  }).then((result) => {
    if (result.ok) {
      const response: GifCompressionWorkerResponse = {
        requestId: request.requestId,
        ok: true,
        buffer: result.buffer,
      };
      workerScope.postMessage(response, [result.buffer]);
      return;
    }
    const response: GifCompressionWorkerResponse = {
      requestId: request.requestId,
      ok: false,
      reason: result.reason,
    };
    workerScope.postMessage(response);
  });
};
