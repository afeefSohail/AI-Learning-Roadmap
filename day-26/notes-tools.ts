// Day 26: two tools over a small notes store. list_notes is safe. delete_note is the dangerous one.
// The store is passed in, so tests can look at it and nothing touches a real file.
import { tool } from "@langchain/core/tools";
import * as z from "zod";

export type NotesStore = Map<string, string>;

export const seedNotes = (): NotesStore =>
  new Map([
    ["n1", "Buy milk"],
    ["n2", "Call the bank"],
    ["n3", "Read the interrupts page"],
  ]);

export const makeNoteTools = (store: NotesStore) => [
  tool(
    () =>
      store.size === 0
        ? "No notes."
        : [...store].map(([id, text]) => `${id}: ${text}`).join("\n"),
    {
      name: "list_notes",
      description: "List all notes with their ids.",
      schema: z.object({}),
    },
  ),
  tool(
    ({ id }) => {
      if (!store.has(id)) return `No note with id ${id}.`;
      store.delete(id);
      return `Deleted note ${id}.`;
    },
    {
      name: "delete_note",
      description: "Delete one note by id. This cannot be undone.",
      schema: z.object({
        id: z.string().describe("The note id, for example n1"),
      }),
    },
  ),
];

// Tools that must wait for a person.
export const DANGEROUS = new Set(["delete_note"]);
