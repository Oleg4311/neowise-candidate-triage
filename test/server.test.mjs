// HTTP integration tests: the real `node server.mjs` with the real mock-ai.mjs.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
const DRAFT = "Спасибо за обращение. Уточним детали заявки.";

let child;
let baseUrl;

before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: "0" }, // the OS picks a free port
    stdio: ["ignore", "pipe", "ignore"],
  });
  baseUrl = await new Promise((resolve, reject) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const url = line.match(/http:\/\/\S+/)?.[0];
      if (url) resolve(url);
    });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`server exited with code ${code}`)));
  });
}, { timeout: 10_000 });

after(async () => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
});

async function post(body) {
  const response = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(5_000),
  });
  return { status: response.status, body: await response.json() };
}

const send = (text) => post(JSON.stringify({ text }));

describe("successful triage", () => {
  for (const [text, topic] of [
    ["Где моя доставка?", "delivery"],
    ["Сколько это стоит? Интересует цена", "pricing"],
    ["Здравствуйте, есть вопрос", "other"],
  ]) {
    test(`returns a ready ${topic} draft`, async () => {
      assert.deepEqual(await send(text), { status: 200, body: { status: "ready", topic, draft: DRAFT } });
    });
  }
});

describe("invalid input", () => {
  const cases = {
    "empty string": '{"text":""}',
    "whitespace only": '{"text":" \\t\\r\\n "}',
    "missing text": "{}",
    "text: null": '{"text":null}',
    "text: number": '{"text":123}',
    "text: boolean": '{"text":true}',
    "text: array": '{"text":["доставка"]}',
    "text: object": '{"text":{"value":"доставка"}}',
    "broken JSON": '{"text":',
    "empty body": "",
    "JSON null": "null",
    "JSON number": "42",
    "JSON string": '"доставка"',
    "JSON array": '[{"text":"доставка"}]',
    "body over 1 MiB": JSON.stringify({ text: "a".repeat(1024 * 1024) }),
  };
  for (const [name, body] of Object.entries(cases)) {
    test(name, async () => {
      assert.deepEqual(await post(body), { status: 400, body: { status: "invalid_input" } });
    });
  }
});

describe("model failures", () => {
  for (const tag of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    test(`${tag} requires manual review`, async () => {
      assert.deepEqual(await send(`доставка ${tag}`), { status: 200, body: MANUAL_REVIEW });
    });
  }

  test("[timeout] requires manual review without waiting for the model", async () => {
    const started = performance.now();
    const reply = await send("доставка [timeout]");
    const elapsed = performance.now() - started;

    assert.deepEqual(reply, { status: 200, body: MANUAL_REVIEW });
    // Limit is 300 ms, the mock takes 1200 ms; the margin keeps CI stable.
    assert.ok(elapsed < 1_000, `replied in ${Math.round(elapsed)} ms`);
  });

  test("the server keeps working after failures", async () => {
    const reply = await send("Когда доставка?");
    assert.equal(reply.body.status, "ready");
  });
});

describe("other routes", () => {
  test("GET / serves the page", async () => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.match(await response.text(), /<form/);
  });

  test("unknown routes return 404", async () => {
    for (const path of ["/missing", "/api/triage"]) {
      const response = await fetch(`${baseUrl}${path}`);
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { status: "not_found" });
    }
  });
});
