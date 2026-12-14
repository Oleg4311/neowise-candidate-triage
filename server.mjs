import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { triage } from "./triage.mjs";

const MAX_BODY_BYTES = 1024 * 1024;
const html = await readFile(new URL("./index.html", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

// Returns the request text, or null if the body does not satisfy the contract.
async function readText(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    // An oversized body is still drained, so the client can receive the reply.
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) return null;

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
  const text = body?.text;
  return typeof text === "string" && text.trim() !== "" ? text : null;
}

async function handleTriage(request, response) {
  const text = await readText(request);
  if (text === null) return json(response, 400, { status: "invalid_input" });
  return json(response, 200, await triage(text));
}

const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch (error) {
    console.error(`server: request failed (${error.name})`);
    json(response, 500, { status: "server_error" });
  }
});

server.listen(Number(process.env.PORT || 3000), "127.0.0.1", () => {
  console.log(`Listening on http://127.0.0.1:${server.address().port}`);
});
