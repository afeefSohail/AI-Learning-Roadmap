import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { HumanMessage, ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import * as z from "zod";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deletes, reset, state } from "../day-20/mock-api.js";
import { threadConfig } from "../day-26/approval-agent.js";
import { assertRulesMatch, connectMcp, dangerousNames } from "./mcp-tools.js";
import { driveMcp, isElicitation, parseApproval, parseConfirm, responsesFor, type Asker, type Choice } from "./elicit.js";
import { makeAgent, startWorld, type World } from "./harness.js";

let world: World;
before(async () => { world = await startWorld(); });
after(async () => { await world.stop(); });

/** An Asker that records every question and answers from a script. */
function asker(approve: "approve" | "reject" | "edit-12", confirm: Choice) {
  const seen = { approvals: 0, confirms: [] as string[], deletesAtApproval: -1 };
  const ask: Asker = {
    approve: async () => {
      seen.approvals++;
      seen.deletesAtApproval = deletes().length; // nothing may be deleted before the person answers
      return approve === "approve" ? { action: "approve" } : approve === "reject" ? { action: "reject" } : { action: "edit", args: { photoId: 12 } };
    },
    confirm: async (p) => {
      seen.confirms.push(Object.values(p.requests).map((r) => r.message).join(" | "));
      return confirm;
    },
  };
  return { ask, seen };
}
const run = (agent: Parameters<typeof driveMcp>[0], ask: Asker, id: string) =>
  driveMcp<{ messages: { content: unknown; status?: string }[] }>(agent, { messages: [new HumanMessage("go")] }, threadConfig(id), ask);
const text = (m: { content: unknown }) => String(m.content);

// ---- the tools the adapter hands over ----
test("the adapter prefixes every tool with the server name, and the annotations come with it", async () => {
  reset();
  const conn = await connectMcp({ url: world.url, token: "token-a" });
  try {
    assert.deepEqual(conn.tools.map((t) => t.name).sort(), [
      "userauth_delete_photo", "userauth_get_me", "userauth_get_photo", "userauth_list_photos", "userauth_update_profile",
    ]);
    const del = conn.tools.find((t) => t.name === "userauth_delete_photo") as unknown as { metadata: { annotations: { destructiveHint: boolean } } };
    assert.equal(del.metadata.annotations.destructiveHint, true);
  } finally { await conn.close(); }
});

test("dangerous means: not explicitly read-only. update_profile and delete_photo, by their prefixed names", async () => {
  const conn = await connectMcp({ url: world.url, token: "token-a" });
  try { assert.deepEqual([...conn.dangerous].sort(), ["userauth_delete_photo", "userauth_update_profile"]); }
  finally { await conn.close(); }
});

test("a tool with no annotations at all counts as dangerous (fail closed)", () => {
  const bare = tool(() => "x", { name: "mystery", description: "no annotations", schema: z.object({}) });
  const readOnly = Object.assign(tool(() => "x", { name: "peek", description: "read only", schema: z.object({}) }), { metadata: { annotations: { readOnlyHint: true } } });
  assert.deepEqual([...dangerousNames([bare, readOnly])], ["mystery"]);
});

test("a rule with the 1.x name matches nothing, and assertRulesMatch says so and lists the real names", async () => {
  const conn = await connectMcp({ url: world.url, token: "token-a" });
  try {
    assert.throws(() => assertRulesMatch(["delete_photo"], conn.tools), /match no tool: delete_photo.*userauth_delete_photo/);
    assert.doesNotThrow(() => assertRulesMatch(["userauth_delete_photo"], conn.tools));
  } finally { await conn.close(); }
});

// ---- the agent ----
test("a read-only call runs with no question at all", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_list_photos", args: {} }]);
  try {
    const { ask, seen } = asker("reject", "decline");
    const out = await run(agent, ask, "t-read");
    assert.equal(seen.approvals, 0);
    assert.equal(seen.confirms.length, 0);
    assert.match(text(out.messages.at(-2)!), /a-11\.jpg/);
  } finally { await conn.close(); }
});

test("delete_photo: first the Day 26 approval, then the server's own question, then the delete", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_delete_photo", args: { photoId: 11 } }], {});
  try {
    const { ask, seen } = asker("approve", "accept");
    const out = await run(agent, ask, "t-both");
    assert.equal(seen.approvals, 1);
    assert.equal(seen.deletesAtApproval, 0, "nothing deleted while waiting for the first answer");
    assert.equal(seen.confirms.length, 1);
    assert.match(seen.confirms[0], /Delete photo 11\?.*cannot be undone/s);
    assert.equal(deletes().length, 1);
    assert.deepEqual(state.photos.map((p) => p.id), [12, 21]);
    assert.match(text(out.messages.at(-2)!), /Photo 11 was deleted/);
  } finally { await conn.close(); }
});

test("the person says yes to the model but no to the server: the photo stays", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_delete_photo", args: { photoId: 11 } }]);
  try {
    const { ask, seen } = asker("approve", "decline");
    const out = await run(agent, ask, "t-decline");
    assert.equal(seen.confirms.length, 1);
    assert.equal(deletes().length, 0);
    assert.equal(state.photos.length, 3);
    assert.match(text(out.messages.at(-2)!), /The user declined/);
  } finally { await conn.close(); }
});

test("a rejection at the first question means the server is never asked", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_delete_photo", args: { photoId: 11 } }]);
  try {
    const { ask, seen } = asker("reject", "accept");
    await run(agent, ask, "t-reject");
    assert.equal(seen.confirms.length, 0);
    assert.equal(deletes().length, 0);
  } finally { await conn.close(); }
});

test("two deletes in one step: a photo goes only if ITS question was accepted (the answers can collide, and then it fails closed)", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [
    { name: "userauth_delete_photo", args: { photoId: 11 } },
    { name: "userauth_delete_photo", args: { photoId: 12 } },
  ]);
  try {
    const { ask, seen } = asker("approve", "accept");
    // The person accepts photo 11 and declines photo 12. The question text says which photo it is about.
    ask.confirm = async (p) => {
      const msg = Object.values(p.requests).map((r) => r.message).join(" ");
      seen.confirms.push(msg);
      return /photo 11\?/.test(msg) ? "accept" : "decline";
    };
    await run(agent, ask, "t-two");
    assert.ok(seen.confirms.length >= 2, "both photos were asked about");
    assert.ok(state.photos.some((p) => p.id === 12), "photo 12 was declined, so it is still there");
    assert.ok(state.photos.some((p) => p.id === 21), "someone else's photo is untouched");
  } finally { await conn.close(); }
});

test("edit: the approval node runs the tool itself, and the server's question still reaches the person", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_delete_photo", args: { photoId: 11 } }]);
  try {
    const { ask, seen } = asker("edit-12", "accept");
    const out = await run(agent, ask, "t-edit");
    assert.equal(seen.confirms.length, 1, "the pause inside the edit path was not swallowed");
    assert.match(seen.confirms[0], /Delete photo 12\?/);
    assert.deepEqual(state.photos.map((p) => p.id), [11, 21]);
    assert.match(text(out.messages.at(-2)!), /edited the arguments.*Photo 12 was deleted/s);
  } finally { await conn.close(); }
});

test("legacy mode: the server cannot ask, so an approved delete is refused and the model is told", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_delete_photo", args: { photoId: 11 } }], { mode: "legacy" });
  try {
    const { ask, seen } = asker("approve", "accept");
    const out = await run(agent, ask, "t-legacy");
    assert.equal(seen.approvals, 1);
    assert.equal(seen.confirms.length, 0);
    assert.equal(deletes().length, 0);
    const toolMsg = out.messages.find((m) => ToolMessage.isInstance(m))!;
    assert.equal(toolMsg.status, "error");
    assert.match(text(toolMsg), /cannot ask the user for confirmation/);
  } finally { await conn.close(); }
});

test("a rule with the wrong name: our gate is skipped, and only the server's question is left", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_delete_photo", args: { photoId: 11 } }], {
    dangerous: () => new Set(["delete_photo"]), // the 1.x name. It matches nothing.
  });
  try {
    const { ask, seen } = asker("reject", "accept");
    await run(agent, ask, "t-wrong-name");
    assert.equal(seen.approvals, 0, "the Day 26 gate never fired");
    assert.equal(seen.confirms.length, 1);
    assert.equal(deletes().length, 1, "only the server's own question stood between the model and the delete");
  } finally { await conn.close(); }
});

test("a bad token reaches the model as a tool error, not as an HTTP 401", async () => {
  reset();
  const { conn, agent } = await makeAgent(world, [{ name: "userauth_list_photos", args: {} }], { token: "nope" });
  try {
    const { ask } = asker("reject", "decline");
    const out = await run(agent, ask, "t-401");
    const toolMsg = out.messages.find((m) => ToolMessage.isInstance(m))!;
    assert.equal(toolMsg.status, "error");
    assert.match(text(toolMsg), /Authentication required/);
  } finally { await conn.close(); }
});

// ---- connecting ----
test("a server that answers everything as JSON: auto mode gets no answer and fails with a clear message, legacy works", () => {
  // Own process: the SDK leaves a 60 s timer behind (see json-server-check.ts).
  const out = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./json-server-check.ts", import.meta.url))], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").at(-1)!);
  assert.match(out.auto, /No answer from the MCP server in 1500 ms.*legacy/s);
  assert.ok(out.autoMs < 5000, "it did not wait for the adapter's 60 s");
  assert.equal(out.legacyTools, 5);
});

// ---- the answer helper ----
const form = (props: Record<string, { type: string }>) =>
  ({ type: "mcp_elicitation", server: "s", tool: "t", requests: { k: { message: "m", requestedSchema: { type: "object", properties: props } } } }) as never;

test("responsesFor: accept ticks boolean fields; any other field type, or a url request, is declined", () => {
  assert.deepEqual(responsesFor(form({ confirm: { type: "boolean" } }), "accept"), { k: { action: "accept", content: { confirm: true } } });
  assert.equal(responsesFor(form({ confirm: { type: "boolean" }, note: { type: "string" } }), "accept").k.action, "decline");
  assert.equal(responsesFor(form({}), "accept").k.action, "decline");
  const url = { type: "mcp_elicitation", server: "s", tool: "t", requests: { k: { mode: "url", message: "m", url: "https://x" } } } as never;
  assert.equal(responsesFor(url, "accept").k.action, "decline");
  assert.equal(responsesFor(form({ confirm: { type: "boolean" } }), "cancel").k.action, "cancel");
  assert.equal(isElicitation({ type: "mcp_elicitation" }), true);
  assert.equal(isElicitation({ question: "Approve these tool calls?" }), false);
});

test("terminal answers: y approves, e <number> edits photoId, anything else rejects or declines", () => {
  assert.deepEqual(parseApproval("y"), { action: "approve" });
  assert.deepEqual(parseApproval("e 12"), { action: "edit", args: { photoId: 12 } });
  assert.deepEqual(parseApproval("e n3"), { action: "reject", reason: "e n3" });
  assert.deepEqual(parseApproval(""), { action: "reject", reason: undefined });
  assert.equal(parseConfirm("Y"), "accept");
  assert.equal(parseConfirm("yes please"), "decline");
  assert.equal(parseConfirm(""), "decline");
});
