// Day 26: what goes wrong around interrupt(). Every probe prints the REAL result.
// Run: npx tsx day-26/interrupt-pitfalls.ts
import {
  Command,
  END,
  MemorySaver,
  START,
  StateGraph,
  StateSchema,
  interrupt,
} from "@langchain/langgraph";
import * as z from "zod";

const State = new StateSchema({ out: z.string().default("") });
const cfg = (id: string) => ({ configurable: { thread_id: id } });
const show = async (title: string, fn: () => Promise<unknown>) => {
  try {
    console.log(`${title}\n  -> ${JSON.stringify(await fn())}\n`);
  } catch (e) {
    console.log(
      `${title}\n  -> ${(e as Error).name}: ${(e as Error).message.split("\n")[0]}\n`,
    );
  }
};
const build = (
  node: (s: typeof State.State) => unknown,
  saver: MemorySaver | undefined = new MemorySaver(),
) =>
  new StateGraph(State)
    .addNode("n", node as never)
    .addEdge(START, "n")
    .addEdge("n", END)
    .compile({ checkpointer: saver });
const paused = (r: unknown) =>
  JSON.stringify(
    (r as { __interrupt__?: unknown[] }).__interrupt__?.length ?? 0,
  ) + " interrupt(s)";

// 1. A bare try/catch around interrupt().
await show(
  "1. try { interrupt() } catch {}  (the pause is an exception, so the catch eats it)",
  async () => {
    const g = build(() => {
      let answer = "no answer";
      try {
        answer = interrupt("approve?") as string;
      } catch {
        answer = "caught the pause";
      }
      return { out: answer };
    });
    const r = await g.invoke({}, cfg("p1"));
    return { result: r, next: (await g.getState(cfg("p1"))).next };
  },
);

// 2. Code before interrupt() runs again on resume.
let before = 0;
await show(
  "2. a counter above interrupt(): how many times does it run across pause + resume?",
  async () => {
    const g = build(() => {
      before++;
      const a = interrupt("approve?") as string;
      return { out: a };
    });
    await g.invoke({}, cfg("p2"));
    const mid = before;
    await g.invoke(new Command({ resume: "yes" }), cfg("p2"));
    return { afterPause: mid, afterResume: before };
  },
);

// 3. Resume a thread_id that never paused.
await show("3. resume with a thread_id that does not exist", async () => {
  const g = build(() => ({ out: String(interrupt("approve?")) }));
  return await g.invoke(new Command({ resume: "yes" }), cfg("nope"));
});

// 4. Send new input to a paused thread instead of a Command.
await show(
  "4. invoke a PAUSED thread with fresh input instead of Command({ resume })",
  async () => {
    let runs = 0;
    const g = build(() => {
      runs++;
      return { out: String(interrupt("approve?")) };
    });
    await g.invoke({}, cfg("p4"));
    const r = await g.invoke({ out: "fresh input" }, cfg("p4"));
    return {
      runsOfNode: runs,
      result: paused(r),
      next: (await g.getState(cfg("p4"))).next,
    };
  },
);

// 5. Resume a thread that already finished.
await show("5. resume a thread that already finished", async () => {
  const g = build(() => ({ out: String(interrupt("approve?")) }));
  await g.invoke({}, cfg("p5"));
  await g.invoke(new Command({ resume: "first" }), cfg("p5"));
  return await g.invoke(new Command({ resume: "second" }), cfg("p5"));
});

// 6. Two interrupts in one node: one resume answers only the first.
await show("6. two interrupt() calls in one node, resumed once", async () => {
  const g = build(() => {
    const a = interrupt("first?") as string;
    const b = interrupt("second?") as string;
    return { out: `${a}+${b}` };
  });
  await g.invoke({}, cfg("p6"));
  const r1 = await g.invoke(new Command({ resume: "A" }), cfg("p6"));
  const r2 = await g.invoke(new Command({ resume: "B" }), cfg("p6"));
  return {
    afterFirstResume: paused(r1),
    asking: (r1 as { __interrupt__?: { value: unknown }[] }).__interrupt__?.[0]
      ?.value,
    final: r2,
  };
});

// 7. A payload that is not JSON-serializable. (JSON.stringify would hide a function, so look at types.)
await show(
  "7. interrupt() with a function and a Date in the payload",
  async () => {
    const g = build(() => ({
      out: String(interrupt({ cb: () => 1, when: new Date(0) })),
    }));
    const r = (await g.invoke({}, cfg("p7"))) as {
      __interrupt__?: { value: Record<string, unknown> }[];
    };
    const live = r.__interrupt__?.[0]?.value ?? {};
    const saved = ((await g.getState(cfg("p7"))).tasks[0]?.interrupts[0]
      ?.value ?? {}) as Record<string, unknown>;
    return {
      returnedNow: { cb: typeof live.cb, when: typeof live.when },
      readBackFromCheckpoint: { cb: typeof saved.cb, when: typeof saved.when },
    };
  },
);
