// Day 29: a supervisor with two specialists.
//
//   user -> supervisor --ask_notes({request})---> notes agent  (Day 26 agent: list_notes safe, delete_note gated)
//                      --ask_photos({request})--> photos agent (Day 28 agent: MCP tools, gated by the server's annotations)
//
// Who asks the person? The SPECIALIST that owns the dangerous tool. The supervisor gets an empty dangerous set.
// If the supervisor gated ask_photos as well, one delete would cost three questions: "may I call the photos agent?",
// "may the photos agent call delete_photo?", and the server's own confirmation.
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { buildApprovalAgent } from "../day-26/approval-agent.js";
import { DANGEROUS as NOTES_DANGEROUS, makeNoteTools, type NotesStore } from "../day-26/notes-tools.js";
import { Exclusive, makeSubagentTool } from "./subagent-tool.js";

export const SUPERVISOR_PROMPT =
  "You coordinate two specialists. ask_notes handles the user's notes. ask_photos handles the user's photos. " +
  "Each specialist sees only the request you send, so put every detail in it (ids included). " +
  "Call only ONE specialist per step. If a specialist answers that it did not run because another one is working, call it again in your next step. Keep answers short.";
export const NOTES_PROMPT = "You manage the user's notes. Use the tools. Reply with one short sentence saying what you did.";
export const PHOTOS_PROMPT = "You manage the user's photos on the UserAuth service. Use the tools. Reply with one short sentence saying what you did.";

export type Team = {
  supervisorModel: BaseChatModel;
  notesModel: BaseChatModel;
  photosModel: BaseChatModel;
  notes: NotesStore;
  photoTools: StructuredToolInterface[];
  photoDangerous: Set<string>;
  /** The supervisor's checkpointer. The specialists get none of their own: they borrow this one. */
  checkpointer: BaseCheckpointSaver;
  /** Leave out. Only probe 6 sets it, to count the extra questions a gated supervisor causes. */
  supervisorGate?: Set<string>;
};

export function buildTeam(t: Team) {
  const notesAgent = buildApprovalAgent(t.notesModel, makeNoteTools(t.notes), undefined, NOTES_DANGEROUS, NOTES_PROMPT);
  const photosAgent = buildApprovalAgent(t.photosModel, t.photoTools, undefined, t.photoDangerous, PHOTOS_PROMPT);
  // One specialist per step. See subagent-tool.ts, rule 3.
  const exclusive = new Exclusive();
  const askNotes = makeSubagentTool({ name: "ask_notes", description: "Ask the notes specialist to list or delete notes.", agent: notesAgent, exclusive });
  const askPhotos = makeSubagentTool({ name: "ask_photos", description: "Ask the photos specialist to list, read, update or delete photos.", agent: photosAgent, exclusive });
  return buildApprovalAgent(t.supervisorModel, [askNotes, askPhotos], t.checkpointer, t.supervisorGate ?? new Set(), SUPERVISOR_PROMPT);
}
