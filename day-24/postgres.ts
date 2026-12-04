// Day 24: connect the checkpointer to Postgres.
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";

export async function makePostgresSaver(connectionString: string) {
  const saver = PostgresSaver.fromConnString(connectionString);
  // Creates the checkpoint tables the first time. Safe to call on every start.
  await saver.setup();
  return saver;
}
