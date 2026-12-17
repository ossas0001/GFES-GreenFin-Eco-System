export class RequestLimitError extends Error {
  readonly status = 413;
}

/** Count actual streamed bytes: Content-Length can be absent or forged. */
export async function boundedRequest(request: Request, maximumBytes: number): Promise<Request> {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > maximumBytes) throw new RequestLimitError("請求內容過大");
  if (!request.body) return request;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestLimitError("請求內容過大");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new Request(request, { body: bytes });
}
