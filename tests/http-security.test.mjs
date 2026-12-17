import assert from "node:assert/strict";
import test from "node:test";
import { boundedRequest, RequestLimitError } from "../worker/http-security.ts";

test("counts streamed bytes when Content-Length is missing or understated", async () => {
  for (const headers of [{}, { "content-length": "1" }]) {
    let cancelled = false;
    const body = new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(5)); },
      cancel() { cancelled = true; },
    });
    const request = new Request("http://localhost/api/auth", { method: "POST", body, duplex: "half", headers });
    await assert.rejects(boundedRequest(request, 8), RequestLimitError);
    assert.equal(cancelled, true);
  }
});

test("rejects declared oversized payload before reading, and preserves valid JSON", async () => {
  const tooBig = new Request("http://localhost/api/auth", { method: "POST", headers: { "content-length": "99" }, body: "{}" });
  await assert.rejects(boundedRequest(tooBig, 8), RequestLimitError);
  const request = new Request("http://localhost/api/auth", { method: "POST", headers: { "content-type": "application/json", "x-test": "yes" }, body: '{"a":1}' });
  const bounded = await boundedRequest(request, 7);
  assert.deepEqual(await bounded.json(), { a: 1 });
  assert.equal(bounded.headers.get("x-test"), "yes");
  assert.equal(bounded.method, "POST");
});
