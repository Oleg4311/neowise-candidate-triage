// Runs the real script from index.html against a minimal fake DOM and a fetch
// that the test resolves by hand, to control the order of responses.
// It checks state logic only, not rendering in a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*)<\/script>/)[1];

const MANUAL = "Не удалось автоматически разобрать заявку. Требуется ручная обработка";

function openPage() {
  const elements = {};
  const querySelector = (selector) => (elements[selector] ??= {
    value: "",
    textContent: "",
    className: "",
    hidden: selector === "#card" || selector === "#input-error",
    listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    setAttribute() {},
  });
  const requests = [];
  const timers = [];
  runInNewContext(script, {
    document: { querySelector },
    AbortController,
    setTimeout: (callback) => timers.push(callback),
    clearTimeout: () => {},
    fetch: (url, options) => new Promise((resolve, reject) => {
      requests.push({
        options,
        reply: (status, body) => resolve({ status, json: async () => body }),
        fail: () => reject(new TypeError("fetch failed")),
      });
    }),
  });

  return {
    requests,
    timers,
    el: querySelector,
    submit(text) {
      querySelector("#message").value = text;
      return querySelector("form").listeners.submit({ preventDefault() {} });
    },
    type(text) {
      querySelector("#message").value = text;
      querySelector("#message").listeners.input();
    },
  };
}

const ready = (draft, topic = "delivery") => ({ status: "ready", topic, draft });
const manual = { status: "manual_review", topic: null, draft: null };

function assertNoDraft(page) {
  assert.equal(page.el("#card").hidden, true);
  assert.equal(page.el("#topic").textContent, "");
  assert.equal(page.el("#draft").textContent, "");
}

async function showDraft(page) {
  const done = page.submit("Где доставка?");
  page.requests.at(-1).reply(200, ready("Старый черновик"));
  await done;
  assert.equal(page.el("#draft").textContent, "Старый черновик");
}

test("shows the topic in Russian and the draft as text", async () => {
  const page = openPage();
  const done = page.submit("Где доставка?");
  assert.equal(page.el("#status").className, "loading");
  page.requests[0].reply(200, ready("<img src=x onerror=alert(1)>"));
  await done;

  assert.equal(page.el("#card").hidden, false);
  assert.equal(page.el("#topic").textContent, "Доставка");
  assert.equal(page.el("#draft").textContent, "<img src=x onerror=alert(1)>");
  assert.equal(page.el("#status").textContent, "");
});

for (const [name, respond] of [
  ["manual_review", (request) => request.reply(200, manual)],
  ["a network error", (request) => request.fail()],
  ["an unexpected HTTP status", (request) => request.reply(500, { status: "server_error" })],
  ["an unknown topic", (request) => request.reply(200, ready("Ответ", "refund"))],
  ["a blank draft", (request) => request.reply(200, ready("  "))],
  ["a null body", (request) => request.reply(200, null)],
]) {
  test(`removes the previous draft on ${name}`, async () => {
    const page = openPage();
    await showDraft(page);
    const done = page.submit("Новая заявка");
    assertNoDraft(page); // cleared before the reply arrives
    respond(page.requests.at(-1));
    await done;

    assertNoDraft(page);
    assert.equal(page.el("#status").textContent, MANUAL);
    assert.equal(page.el("#message").value, "Новая заявка");
  });
}

test("does not send blank input and clears the previous draft", async () => {
  const page = openPage();
  await showDraft(page);
  await page.submit("  \n\t ");

  assert.equal(page.requests.length, 1);
  assertNoDraft(page);
  assert.equal(page.el("#input-error").hidden, false);
});

test("shows the server's invalid_input next to the field", async () => {
  const page = openPage();
  const done = page.submit("Заявка");
  page.requests[0].reply(400, { status: "invalid_input" });
  await done;

  assert.equal(page.el("#input-error").hidden, false);
  assert.equal(page.el("#status").textContent, "");
});

test("a late reply does not overwrite a newer one", async () => {
  const page = openPage();
  const first = page.submit("Первая");
  const second = page.submit("Вторая");
  assert.equal(page.requests[0].options.signal.aborted, true);

  page.requests[1].reply(200, ready("Второй черновик", "pricing"));
  await second;
  page.requests[0].reply(200, ready("Первый черновик")); // arrives despite the abort
  await first;

  assert.equal(page.el("#draft").textContent, "Второй черновик");
  assert.equal(page.el("#topic").textContent, "Стоимость");
});

test("a stale failure does not end the current request's loading state", async () => {
  const page = openPage();
  const first = page.submit("Первая");
  const second = page.submit("Вторая");
  page.requests[0].fail();
  await first;
  assert.equal(page.el("#status").className, "loading");

  page.requests[1].reply(200, ready("Второй черновик"));
  await second;
  assert.equal(page.el("#draft").textContent, "Второй черновик");
});

for (const [name, change] of [
  ["blank input is submitted", (page) => page.submit(" ")],
  ["the text is edited", (page) => page.type("Другая заявка")],
]) {
  test(`a pending reply is ignored after ${name}`, async () => {
    const page = openPage();
    const pending = page.submit("Первая");
    await change(page);
    page.requests[0].reply(200, ready("Устаревший черновик"));
    await pending;

    assertNoDraft(page);
    assert.equal(page.el("#status").textContent, "");
  });
}

test("a request that hangs is aborted by the client timeout", () => {
  const page = openPage();
  page.submit("Заявка");
  page.timers[0]();
  assert.equal(page.requests[0].options.signal.aborted, true);
});
