# Day 21 notes: Why graphs?

## Read before coding (about 45 min)
- LangGraph Graph API: state, nodes, edges, reducers, START/END, compile [https://docs.langchain.com/oss/javascript/langgraph/graph-api#reducers]
- LangGraph quickstart [https://docs.langchain.com/oss/javascript/langgraph/quickstart]
- StateGraph reference [https://reference.langchain.com/javascript/classes/_langchain_langgraph.index.StateGraph.html]
- Define Input and Out Schema [https://docs.langchain.com/oss/javascript/langgraph/graph-api-state#define-input-and-output-schemas]
- Resetting a reducer field [https://docs.langchain.com/oss/javascript/langgraph/graph-api-state#resetting-a-reducer-field]
- Define and Update State [https://docs.langchain.com/oss/javascript/langgraph/graph-api-state]
- Control flow [https://docs.langchain.com/oss/javascript/langgraph/graph-api-control-flow]
- Build and Command [https://docs.langchain.com/oss/javascript/langgraph/graph-api-send-command]
- Configure Nodes [https://docs.langchain.com/oss/javascript/langgraph/graph-api-nodes]
- LangChain Reference Guide: [https://reference.langchain.com/javascript/langchain-langgraph]

Install: `npm i @langchain/langgraph @langchain/core zod` (needs zod 3.25+ or 4; your repo already has 4.6.7)

## Answer these before you run the code (your own words)
1. What are the three parts of a graph in LangGraph (state, nodes, edges)? What does each one hold?
* `State`: A shared snapshot of the application. Usually a typed schema.
* `Nodes`: Functions that read state, do work, and return updates.
* `Edges`: Fixed or conditional transitions that determine the next node.

2. A node returns `{ trail: ["draft"] }`. Why doesn't that wipe out the earlier trail? What would happen without the reducer?
* Nodes return partial updates. A node returns only the keys it wants to change. LangGraph applies each key's update to the state through that key's reducer.
* With a reducer. For example, Annotated[list, operator.add] in Python, or a reducer function in Annotation in LangGraph.js. The merge is old_value + update. If the trail was ["start", "research"], it becomes ["start", "research", "draft"]. Each node adds its step without knowing what came before.
* Without a reducer. The key's default behaviour is "last value wins". The update overwrites the old value, so the trail becomes just ["draft"] and the earlier steps are lost.
* Parallel branches. If two nodes write the same key in the same step and it has no reducer, LangGraph raises an error (InvalidUpdateError), because it can't decide which write wins. A reducer lets both writes combine.
* Keys the node doesn't return are untouched. Only keys that appear in the returned object are updated.

3. Why must you call `.compile()` before `.invoke()`?
* Summary:
   * `StateGraph` is only a blueprint. `.compile()` validates it and turns it into the runnable that has `.invoke()`.
* Explaination:
   * `What you build before compiling`. You declare the state schema (with its reducers), add nodes, and add edges. That is a description of a graph, and it has no execution engine.
   * What .compile() does:
      * `Validates the structure`. It checks that an entry point exists, that edges point to real nodes, and that no node is unreachable or orphaned. Mistakes surface here, before anything runs.
      * `Builds the runtime.` It creates the state channels and wires in each key's reducer, then sets up how nodes are scheduled step by step.
      * `Attaches run-time options`. A checkpointer for saved state and memory, plus interrupts such as interrupt_before. These are passed to .compile().
   * `The result`. It returns a compiled graph that has `.invoke()`, `.stream()` and related methods. The uncompiled `StateGraph` has none of these, so calling `.invoke()` on it fails.
   * `Reuse`. You compile once, then invoke the compiled graph as many times as you like with different inputs.

4. In your Day 7 loop, who decides what runs next? In a graph, who decides?
- Day 7 loop (day-07/agent.ts)
   - The model decides. After every `client.messages.create`, the `stop_reason` tells the loop what to do. If it is  `tool_use`, run the tools. If it is `end_turn`, finish. Anything else returns stopped.
   - The model also picks which tools run. It chooses the tool and its inputs, and your loop executes them.
   - Your code is the executor and the safety net. It does the for loop, the maxSteps cap, and the early-exit cases. You never write "after X, do Y", because the model's output steers each turn.

- Graph
   - You decide the possible paths. You define nodes and the edges between them. A conditional edge is a function you write that reads the state and returns the next node name.
   - The model can still choose inside a node, and your routing function can read its output, such as "did it request a tool?". The graph then follows the route your edges allow. Nothing outside the edges can happen.

5. Name one thing the graph gives you for free that you wrote by hand on Day 7 (state merge, logging, max steps...).
- State merge.
   - **By hand on Day 7:** I keep messages myself. I push the assistant's content, run the tools, then push the tool results as a user message. I also keep running totals for inputTokens, outputTokens and toolCalls.
   - **In a graph:** I declare the state keys once with their reducers (for example, an append reducer on messages). Each node returns only its update, and the graph merges it.

- Other things you did by hand that the graph can also cover:
   - **Step limit**. MAX_STEPS loop corresponds to the graph's recursion limit setting.
   - **Run tracking**. The console.log lines for each step become built-in streaming and tracing.
   - **Checkpointing and interrupts**. I didn't write these on Day 7, but a graph can add them.

6. Name one thing the graph costs you (extra concepts, indirection, debugging).
**Indirection and extra concepts:**.
**Extra concepts:** state schema, reducers, nodes, edges, conditional routing and .compile(). Day 7 needed none of these, because the for loop and the messages array were the whole design.
**Harder reading:** the flow was one top-to-bottom function. In a graph it is spread across node functions and edge definitions, and you have to reconstruct the order from them.
**Harder debugging:** a wrong result may come from a reducer merging the wrong way, or from a routing function sending the run to the wrong node. You trace state step by step instead of reading one loop. A missing reducer can also silently overwrite state, as in your trail example.
Not worth it for a loop this small. Your Day 7 agent has one decision, "tool call or done", so the graph adds structure the task doesn't need.

## Run
npx tsx day-21/hello-graph.ts
node --import tsx --test day-21/hello-graph.test.ts

## After running (fill in)
- Does graph output equal hand-written output? 
Yes. Both give category: 'billing', the same reply, and trail: ['clean', 'classify', 'draft']. The script printed same result: true, and all 7 tests passed.

- Which was easier to read? Which was easier to change (add a 4th step)?
   - Read: the hand-written version was easier for a three-step pipeline. runByHand is one short loop over [clean, classify, draft]. The graph needs a state schema, a reducer, node registration and four addEdge calls before you can see the order.
   - Change: the graph was easier.
      - Graph: add one node function, one .addNode(...), and re-point two edges. For example, make it classify → escalate → draft by replacing classify → draft. The state merge is untouched, because the trail reducer already handles any new node.
      - By hand: adding a step to the steps array is just as easy. But the merge in runByHand is special-cased for trail only. A second list field would need another edit to that merge logic.
   - The graph's real gains show up with branching, loops and parallel steps. For a straight three-step line the two versions are close.
- What did the Mermaid diagram show?
• A straight line: __start__ → clean → classify → draft → __end__.
• It matches your addEdge calls exactly, with no branches or loops.
• The diagram is generated from the compiled graph, so it can't drift from the code.
• Nothing in it shows the state or the reducer. It shows only the order of nodes.
