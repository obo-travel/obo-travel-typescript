/**
 * A complete agent loop with a stub model, no vendor SDK.
 *
 * The stub stands in for a language model. It asks for search_destinations,
 * then find_cheapest_weekends, then writes an answer. Replace stubModel()
 * with a real model call: send `messages` and `tools`, get back either a tool
 * call or a final answer. Only catalogue tools are offered here (live: false),
 * so the loop never runs a live price search.
 *
 *   node build-test/examples/agent-loop.js [--base-url URL]
 */

import { parseArgs } from "node:util";
import { DEFAULT_BASE_URL, OboTravelClient } from "obo-travel";
import { dispatch, toAnthropicTools, toolDefinitions, type AnthropicTool } from "obo-travel/agent-tools";

const MAX_STEPS = 6;

type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; toolCall: ToolCall }
  | { role: "tool"; name: string; content: string };
type ToolCall = { name: string; arguments: Record<string, unknown> };
type Reply = { toolCall: ToolCall } | { answer: string };

/**
 * Pretend model. A real one would decide from `messages` and `tools`, for
 * example: `const reply = await yourModel.create({ messages, tools })`, and
 * you would turn its answer into a tool call or a final text.
 */
function stubModel(messages: Message[], _tools: AnthropicTool[]): Reply {
  const toolResults = messages.filter((m): m is Extract<Message, { role: "tool" }> => m.role === "tool");
  if (toolResults.length === 0) {
    return { toolCall: { name: "search_destinations", arguments: { query: "Lisbon", limit: 3 } } };
  }
  const last = JSON.parse(toolResults[toolResults.length - 1]!.content);
  if (last.error) {
    return { answer: `The tool answered an error: ${last.error.message}` };
  }
  if (toolResults.length === 1) {
    const first = (last.candidates ?? [])[0];
    if (!first) {
      return { answer: "I could not find that place." };
    }
    return {
      toolCall: { name: "find_cheapest_weekends", arguments: { destination_id: first.destination_id, weeks: 8 } },
    };
  }
  const best = (last.weekends ?? [])[0];
  if (!best) {
    return { answer: "No upcoming weekend prices are tracked for that place." };
  }
  const total = best.price?.total ?? {};
  // The link is passed on exactly as received.
  return {
    answer:
      `The lowest priced weekend is ${best.check_in} to ${best.check_out} at about ${total.amount} ${total.currency} ` +
      `(indicative, from tracked prices). See it here: ${best.search_url}`,
  };
}

async function run(client: OboTravelClient, question: string): Promise<string> {
  const tools = toAnthropicTools(toolDefinitions({ live: false }));
  const messages: Message[] = [{ role: "user", content: question }];
  for (let step = 0; step < MAX_STEPS; step++) {
    const reply = stubModel(messages, tools);
    if ("answer" in reply) {
      return reply.answer;
    }
    const call = reply.toolCall;
    console.log(`tool call: ${call.name} ${JSON.stringify(call.arguments)}`);
    messages.push({ role: "assistant", toolCall: call });
    messages.push({ role: "tool", name: call.name, content: await dispatch(client, call.name, call.arguments) });
  }
  return `Stopped after ${MAX_STEPS} steps.`;
}

const { values } = parseArgs({ options: { "base-url": { type: "string", default: DEFAULT_BASE_URL } } });
console.log(await run(new OboTravelClient({ baseUrl: values["base-url"] }), "When is the cheapest weekend in Lisbon?"));
