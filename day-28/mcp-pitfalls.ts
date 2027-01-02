// Day 28: probes. Each one prints what the adapter and the server really do.
// @langchain/mcp-adapters 2.0.3, @modelcontextprotocol/server 2.6.0, @langchain/langgraph 1.7.5.
// npx tsx day-28/mcp-pitfalls.ts
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HumanMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import { createMCPElicitationResume } from "@langchain/mcp-adapters";
import { deletes, reset, state } from "../day-20/mock-api.js";
import { threadConfig } from "../day-26/approval-agent.js";
import { annotationsOf, connectMcp } from "./mcp-tools.js";
import { isElicitation, responsesFor } from "./elicit.js";
import { makeAgent, startWorld } from "./harness.js";

const say = (n: number, q: string, a: unknown) =>
  console.log(`${n}. ${q}\n  -> ${JSON.stringify(a)}`);

const world = await startWorld();

// 1
const conn = await connectMcp({ url: world.url, token: "token-a" });
say(
  1,
  "what names and annotations does the adapter give the tools?",
  conn.tools.map((t) => ({
    name: t.name,
    readOnly: annotationsOf(t).readOnlyHint ?? null,
    destructive: annotationsOf(t).destructiveHint ?? null,
  })),
);

// 2
const del = conn.tools.find((t) => t.name === "userauth_delete_photo")!;
const outside = await (
  del as unknown as { invoke: (a: unknown) => Promise<unknown> }
)
  .invoke({ photoId: 11 })
  .then(
    () => "returned",
    (e: Error) => `threw: ${e.message.slice(0, 90)}`,
  );
say(
  2,
  "call a tool that asks a question WITHOUT a graph around it (no checkpointer)",
  { outcome: outside, photosLeft: state.photos.length },
);
await conn.close();

// 3
const legacy = await connectMcp({
  url: world.url,
  token: "token-a",
  mode: "legacy",
});
const l = await (
  legacy.tools.find((t) => t.name === "userauth_delete_photo") as unknown as {
    invoke: (a: unknown) => Promise<unknown>;
  }
)
  .invoke({ photoId: 11 })
  .then(
    () => "returned",
    (e: Error) => e.message.replace(/^.*returned an error: /, ""),
  );
say(3, "legacy mode: what does delete_photo do when the client cannot ask?", {
  answer: l,
  photosLeft: state.photos.length,
});
await legacy.close();

// 4
reset();
{
  const { conn: c, agent } = await makeAgent(world, [
    { name: "userauth_delete_photo", args: { photoId: 11 } },
  ]);
  const cfg = threadConfig("p4");
  let r = (await agent.invoke({ messages: [new HumanMessage("go")] }, cfg)) as {
    __interrupt__?: { id: string; value: unknown }[];
  };
  const first = r.__interrupt__![0].value as { question?: string };
  r = (await agent.invoke(
    new Command({ resume: { action: "approve" } }),
    cfg,
  )) as typeof r;
  const second = r.__interrupt__![0].value as Record<string, unknown>;
  say(4, "the two pauses of one delete: what does each payload look like?", {
    first: Object.keys(first),
    second: Object.keys(second),
    isElicitation: isElicitation(second),
    arguments: second.arguments,
    requestKeys: Object.keys(second.requests as object),
    message: Object.values(
      second.requests as Record<string, { message: string }>,
    )[0].message.split("\n")[0],
  });
  await agent.invoke(
    new Command({
      resume: createMCPElicitationResume(
        r.__interrupt__![0] as never,
        responsesFor(second as never, "decline"),
      ),
    }),
    cfg,
  );
  say("4b" as never, "after a decline: deletes and photos", {
    deletes: deletes().length,
    photos: state.photos.length,
  });
  await c.close();
}

// 5
reset();
{
  const { conn: c, agent } = await makeAgent(world, [
    { name: "userauth_delete_photo", args: { photoId: 11 } },
    { name: "userauth_delete_photo", args: { photoId: 12 } },
  ]);
  const cfg = threadConfig("p5");
  let r = (await agent.invoke({ messages: [new HumanMessage("go")] }, cfg)) as {
    __interrupt__?: { id: string; value: unknown }[];
    messages?: { content: unknown }[];
  };
  r = (await agent.invoke(
    new Command({ resume: { action: "approve" } }),
    cfg,
  )) as typeof r;
  const steps: unknown[] = [];
  for (let i = 0; i < 4 && r.__interrupt__?.length; i++) {
    const asked = r.__interrupt__.map(
      (p) => (p.value as { arguments?: unknown }).arguments,
    );
    steps.push({ pendingAtOnce: r.__interrupt__.length, asked });
    const resume: Record<string, unknown> = {};
    for (const p of r.__interrupt__)
      Object.assign(
        resume,
        createMCPElicitationResume(
          p as never,
          responsesFor(p.value as never, "accept"),
        ),
      );
    r = (await agent.invoke(new Command({ resume }), cfg)) as typeof r;
  }
  const errors = (r.messages ?? [])
    .map((m) => String(m.content))
    .filter((t) => t.startsWith("Error"));
  say(
    5,
    "two deletes in one step, the person accepts both: how do the questions arrive, and what is deleted?",
    {
      steps,
      photosLeft: state.photos.map((p) => p.id),
      deleteCalls: deletes().map((d) => d.path),
      toolErrors: errors.map((e) => e.slice(0, 110)),
    },
  );
  await c.close();
}

// 6
reset();
{
  const { conn: c, agent } = await makeAgent(
    world,
    [{ name: "userauth_delete_photo", args: { photoId: 11 } }],
    { dangerous: () => new Set(["delete_photo"]) },
  );
  const r = (await agent.invoke(
    { messages: [new HumanMessage("go")] },
    threadConfig("p6"),
  )) as { __interrupt__?: { value: unknown }[] };
  say(
    6,
    'approval rule written with the 1.x name "delete_photo": what is the FIRST pause?',
    {
      firstPauseIsServersQuestion: isElicitation(r.__interrupt__![0].value),
      myGateFired: !isElicitation(r.__interrupt__![0].value),
    },
  );
  await c.close();
}

// 7 (own process: the SDK leaves a 60 s timer behind)
const j = JSON.parse(
  execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      fileURLToPath(new URL("./json-server-check.ts", import.meta.url)),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  )
    .trim()
    .split("\n")
    .at(-1)!,
);
say(
  7,
  "your Day 18 server (responseMode json) with mode auto: what happens, and how long does it take?",
  {
    waitedMs: j.autoMs,
    legacyToolsOnTheSameServer: j.legacyTools,
    message: String(j.auto).slice(0, 60) + "...",
  },
);

await world.stop();
process.exit(0);
