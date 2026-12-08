export function json(data, status = 200, headers) {
  return Response.json(data, { status, headers: { ...headers, "Cache-Control": "no-store" } });
}

export class RequestError extends Error {
  constructor(status, message, headers) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

export async function readJson(request, maxLength = 12000) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new RequestError(415, "Send JSON data.");
  }
  if (Number(request.headers.get("Content-Length")) > maxLength * 4) throw new RequestError(413, "This request is too large.");
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  if (reader) {
    try {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        bytes += chunk.value.byteLength;
        if (bytes <= maxLength * 4) body += decoder.decode(chunk.value, { stream: true });
        if (bytes > maxLength * 4 || body.length > maxLength) {
          void reader.cancel().catch(() => {});
          throw new RequestError(413, "This request is too large.");
        }
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  if (body.length > maxLength) throw new RequestError(413, "This request is too large.");
  try {
    return JSON.parse(body);
  } catch {
    throw new RequestError(400, "This request contains invalid JSON.");
  }
}
