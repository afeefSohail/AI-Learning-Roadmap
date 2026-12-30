// Day 29 test and demo helper: scripted models for the supervisor and both specialists, in front of the Day 28 world.
import { MemorySaver } from "@langchain/langgraph";
import { AIMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { connectMcp } from "../day-28/mcp-tools.js";
import { startWorld, type Call, type World } from "../day-28/harness.js";
import { seedNotes } from "../day-26/notes-tools.js";
import { buildTeam } from "./team.js";

export { startWorld, type World, type Call };

/** A scripted model that also records how many messages each model call was given. */
export function spyModel(steps: (Call[] | string)[]) {
  const m = fakeModel();
  steps.forEach((s, i) =>
    m.respond(
      typeof s === "string"
        ? new AIMessage(s)
        : new AIMessage({ content: "", tool_calls: s.map((c, j) => ({ id: `call_${i}_${j}`, name: c.name, args: c.args })) }),
    ),
  );
  const seen: { count: number; first: string }[] = [];
  const bind = m.bindTools!.bind(m);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (m as any).bindTools = (tools: any) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bound: any = bind(tools);
    const invoke = bound.invoke.bind(bound);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    bound.invoke = (msgs: any[], ...rest: any[]) => {
      seen.push({ count: msgs.length, first: String(msgs.find((x) => x.getType?.() === "human")?.content ?? "") });
      return invoke(msgs, ...rest);
    };
    return bound;
  };
  return { model: m, seen };
}

export type Script = { supervisor: (Call[] | string)[]; notes?: (Call[] | string)[]; photos?: (Call[] | string)[] };

export async function makeTeam(world: World, script: Script, token = "token-a", supervisorGate?: Set<string>) {
  const conn = await connectMcp({ url: world.url, token });
  const supervisor = spyModel(script.supervisor);
  const notesM = spyModel(script.notes ?? ["No notes work."]);
  const photosM = spyModel(script.photos ?? ["No photo work."]);
  const notes = seedNotes();
  const agent = buildTeam({
    supervisorModel: supervisor.model as never,
    notesModel: notesM.model as never,
    photosModel: photosM.model as never,
    notes,
    photoTools: conn.tools,
    photoDangerous: conn.dangerous,
    checkpointer: new MemorySaver(),
    supervisorGate,
  });
  return { agent, conn, notes, seen: { supervisor: supervisor.seen, notes: notesM.seen, photos: photosM.seen } };
}
