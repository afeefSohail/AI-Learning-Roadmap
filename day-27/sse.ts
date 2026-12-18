// Day 27: Server-Sent Events, both directions. Pure functions, no network.
//
// Wire format (same as Day 8): an optional "event:" line, one or more "data:" lines, then a blank line.
// JSON.stringify escapes newlines, so each event's data always stays on one line.
export const formatEvent = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export type SseEvent = { event: string; data: unknown };

// A parser for the client side. Network chunks do not line up with events: a chunk can end in the middle of
// a line, or hold three events. So keep a buffer and only emit an event once its blank line has arrived.
export function createSseParser(onEvent: (e: SseEvent) => void) {
  let buffer = "";
  return {
    push(chunk: string) {
      buffer += chunk.replace(/\r\n/g, "\n");
      let end: number;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let event = "message";
        const data: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith(":")) continue; // comment, often used as a keep-alive
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        }
        if (data.length === 0) continue;
        const text = data.join("\n");
        let parsed: unknown = text;
        try {
          parsed = JSON.parse(text);
        } catch {
          /* not JSON: hand over the raw text */
        }
        onEvent({ event, data: parsed });
      }
    },
    /** Text that arrived but is not a complete event yet. */
    pending: () => buffer,
  };
}
