import { classify } from "./mock-ai.mjs";

const MODEL_TIMEOUT_MS = 300;
const TOPICS = new Set(["delivery", "pricing", "other"]);

// The model reply is untrusted external data: returns { topic, draft } only if
// it satisfies the contract, otherwise null. Throws SyntaxError on non-JSON.
export function parseModelReply(raw) {
  const reply = JSON.parse(raw);
  if (typeof reply !== "object" || reply === null || Array.isArray(reply)) return null;
  const { topic, draft } = reply;
  if (!TOPICS.has(topic) || typeof draft !== "string" || draft.trim() === "") return null;
  return { topic, draft };
}

export async function triage(text) {
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  let reason = "invalid_reply";
  try {
    const reply = parseModelReply(await classify(text, { signal }));
    if (reply) return { status: "ready", topic: reply.topic, draft: reply.draft };
  } catch (error) {
    reason = signal.aborted ? "timeout" : error.name;
  }
  // Only the reason is logged: error messages may quote the request or the draft.
  console.warn(`triage: manual_review (${reason})`);
  return { status: "manual_review", topic: null, draft: null };
}
