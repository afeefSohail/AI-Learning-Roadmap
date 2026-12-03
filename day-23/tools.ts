// Day 23: the same two tools as Day 6 (calculator, time), written as LangChain tools.
// A tool is a name + description + Zod schema + a function. The model only sees the first three.
import { tool } from "@langchain/core/tools";
import * as z from "zod";

export const calculator = tool(
  ({ a, operation, b }) => {
    if (operation === "/" && b === 0) return "Error: division by zero";
    const value = operation === "+" ? a + b : operation === "-" ? a - b : operation === "*" ? a * b : a / b;
    return String(value);
  },
  {
    name: "calculator",
    description: "Do one arithmetic operation on two numbers. Use it for any calculation instead of doing the math yourself.",
    schema: z.object({
      a: z.number().describe("First number"),
      operation: z.enum(["+", "-", "*", "/"]).describe("The operation"),
      b: z.number().describe("Second number"),
    }),
  },
);

// The clock is injectable so tests do not depend on today's date.
export const makeTimeTool = (now: () => Date = () => new Date()) =>
  tool(
    ({ timeZone }) => {
      try {
        return now().toLocaleString("en-GB", { timeZone, dateStyle: "full", timeStyle: "short" });
      } catch {
        return `Error: unknown time zone "${timeZone}"`;
      }
    },
    {
      name: "current_time",
      description: "Get the current date and time in an IANA time zone, for example Asia/Karachi or Europe/London.",
      schema: z.object({
        timeZone: z.string().default("Asia/Karachi").describe("IANA time zone name"),
      }),
    },
  );

export const makeTools = (now?: () => Date) => [calculator, makeTimeTool(now)];
