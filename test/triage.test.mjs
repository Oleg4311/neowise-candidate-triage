// Reply shapes that the provided mock cannot produce.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseModelReply } from "../triage.mjs";

test("accepts a valid reply and drops unknown fields", () => {
  const raw = JSON.stringify({ topic: "pricing", draft: " Ответ ", status: "sent", secret: 1 });
  assert.deepEqual(parseModelReply(raw), { topic: "pricing", draft: " Ответ " });
});

test("rejects replies that break the contract", () => {
  for (const reply of [
    null,
    42,
    "delivery",
    [],
    {},
    { draft: "Ответ" },
    { topic: "Delivery", draft: "Ответ" },
    { topic: ["delivery"], draft: "Ответ" },
    { topic: "delivery" },
    { topic: "delivery", draft: null },
    { topic: "delivery", draft: 1 },
    { topic: "delivery", draft: ["Ответ"] },
    { topic: "delivery", draft: " \n\t " },
  ]) {
    assert.equal(parseModelReply(JSON.stringify(reply)), null, JSON.stringify(reply));
  }
});

test("throws on a reply that is not JSON", () => {
  assert.throws(() => parseModelReply("model output is not JSON"), SyntaxError);
});
