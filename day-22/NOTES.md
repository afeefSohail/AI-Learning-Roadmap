# Day 22 notes: Routing

## Read before coding (about 40 min)
1. - LangGraph quickstart [https://docs.langchain.com/oss/javascript/langgraph/quickstart]
 
2. - LangGraph Graph API, the Edges section (normal, conditional, entry point):
   [https://docs.langchain.com/oss/javascript/langgraph/graph-api]
   Focus: `addConditionalEdges`, the routing function, the path map, and the warning about mixing static and conditional edges from one node.
3. Visualize a graph: https://docs.langchain.com/oss/javascript/langgraph/graph-api-visualize
   Focus: `getGraphAsync()`, `drawMermaid()`, and how a conditional edge looks.
4. StateGraph reference (`addConditionalEdges` signature): https://reference.langchain.com/javascript/classes/_langchain_langgraph.index.StateGraph.html
5. StateGraph reference [https://reference.langchain.com/javascript/classes/_langchain_langgraph.index.StateGraph.html]

## Answer these before you run the code (your own words)
1. In `router-graph.ts`, which function decides where the run goes next: the `classify` node or `routeByTopic`? What does each one return?
   - **Answer:** `routeByTopic` decides. It reads the state and returns the topic string (`"math"`, `"time"` or `"general"`), which is the key in the path map. `classify` is a normal node. It only writes `{ topic, trail: ["classify"] }` into state and does not choose the next node.
2. What is the third argument of `addConditionalEdges` (the path map) for? Name two things it does.
   - **Answer:** (1) It translates the router's return value into a node name (`{ math: "math", time: "time", general: "general" }`). (2) It declares the legal destinations, so the graph can draw one dotted edge per route and fail loudly on a key that is not in the map. Without a map, the diagram drew an edge to every other node.
3. Why does the diagram draw the conditional edges as dotted lines and the others as solid?
   - **Answer:** A solid edge is always followed. A conditional edge is one of several possible exits, and only one is taken per run, so it is dotted. The diagram shows the possibilities, not what one run did.
4. What would happen if you also wrote `.addEdge("classify", "general")` next to the conditional edge? Predict before you run `routing-pitfalls.ts`.
   - **Answer:** A static edge always fires, so both the static edge and the conditional edge run in the same step. Both write the same plain field with no reducer, so LangGraph raises `InvalidUpdateError: ... LastValue can only receive one value per step`. In the router graph, `general` would run on every question next to the routed branch.
5. What happens if the routing function returns a name that is not a node? Predict for two cases: with a path map, and without one.
   - **Answer:** With a path map and a key that is not in it, it throws `Branch condition returned unknown or null destination`. Without a path map and a name that is not a node, it did not throw. The run silently ended after the router's node. Returning `END` also ends the run cleanly.
6. Your Day 7 loop routed with `if (stop_reason === "tool_use")`. How is a conditional edge the same, and what did the graph add?
   - **Answer:** Same idea: look at the latest result, pick one of a few known exits, and send the run there. The graph adds a separate pure routing function that can be tested alone, declared destinations that can be drawn and checked, state merging with reducers instead of `messages.push`, and more exits without nested `if` statements.

## Run
npx tsx day-22/router-graph.ts
npx tsx --test day-22/router-graph.test.ts
npx tsx --test day-22/routing-cases.test.ts
npx tsx day-22/routing-pitfalls.ts

## After running (fill in)
- Which branch did each of the 3 questions take (check the trail)? `What is 12 x 7?` took math (classify > math > finish). `What time is it?` took time (classify > time > finish). `Who wrote Hamlet?` took general (classify > general > finish). All three ran `classify` first and `finish` last.
- What did routing-pitfalls.ts print for each of the 5 cases? Which one surprised you?
  1. Key not in the path map: ERROR `Branch condition returned unknown or null destination`.
  2. No path map, name that is not a node: no error, printed `{"path":"r"}`, so the run just ended.
  3. Router returns END: no error, printed `{"path":"r"}`, the run ended cleanly.
  4. Static edge and conditional edge from the same node: ERROR `InvalidUpdateError ... LastValue can only receive one value per step`.
  5. Diagram with no path map: edges from `r` to `x`, `y` and `__end__`, so every other node.
  - Surprise: case 2. A wrong node name did not raise an error, it silently ended the run.
- Which edges in the diagram are dotted? `classify -.-> math`, `classify -.-> time` and `classify -.-> general`. All other edges are solid.
- Add a 4th topic (for example "weather") to the router. How many places did you edit? 6 places in `router-graph.ts`: the `Topic` enum, the `classify` rules, a new `weatherNode`, `.addNode("weather", ...)`, the path map entry, and `.addEdge("weather", "finish")`. `routeByTopic` needed no change.
- A golden set for the router (`routing-cases.test.ts`). Ten real questions, each with the route or routes it may take. Four of them fit two topics and accept either of the two, for example "What day is it, and will it rain?" (time or weather). On my Mac: 8 passed, 0 failed, 2 reported as todo.
  - The two todo cases are known misses. The rules read `12-5` as a subtraction and `5 x 3` as a multiplication, so "What is the temperature on 12-5?" and "Is it going to rain at 5 x 3 pm?" go to `math`, and a person means `weather`.
  - Why I keep it: the path map only catches a name that does not exist. A model that returns a name that does exist but is the wrong one runs fine, so nothing fails. The set is what would show it. Run it every time the rules or a routing prompt change.
