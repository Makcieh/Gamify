export function json(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function readJson(request, maxLength = 12000) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new RequestError(415, "Send JSON data.");
  }
  if (Number(request.headers.get("Content-Length")) > maxLength * 4) throw new RequestError(413, "This request is too large.");
  const body = await request.text();
  if (body.length > maxLength) throw new RequestError(413, "This request is too large.");
  if (body.length > maxLength) throw new RequestError(413, "This request is too large.");
  try {
    return JSON.parse(body);
  } catch {
    throw new RequestError(400, "This request contains invalid JSON.");
  }
}
