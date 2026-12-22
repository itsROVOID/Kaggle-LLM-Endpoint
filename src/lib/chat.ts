interface ToolCall {
  id: string;
  type: string;
  function: { name: string; arguments: string };
}

export async function aggregateChat(
  resp: Response,
): Promise<Record<string, unknown>> {
  const reader = resp.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let id: string | null = null;
  let model: string | null = null;
  let created: number | null = null;
  let finish: string | null = null;
  let usage: unknown = null;
  let content = "";
  let reasoning = "";
  const toolCalls = new Map<number, ToolCall>();

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let chunk: any;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      id = chunk.id ?? id;
      model = chunk.model ?? model;
      created = chunk.created ?? created;
      if (chunk.usage) usage = chunk.usage;
      const ch = chunk.choices && chunk.choices[0];
      if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta || {};
      if (d.content) content += d.content;
      if (d.reasoning_content) reasoning += d.reasoning_content;
      for (const tc of d.tool_calls || []) {
        const cur: ToolCall = toolCalls.get(tc.index) || {
          id: tc.id || "",
          type: "function",
          function: { name: "", arguments: "" },
        };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.function.name += tc.function.name;
        if (tc.function?.arguments)
          cur.function.arguments += tc.function.arguments;
        toolCalls.set(tc.index, cur);
      }
    }
  }

  const message: {
    role: string;
    content: string | null;
    reasoning_content?: string;
    tool_calls?: ToolCall[];
  } = { role: "assistant", content: content || null };
  if (reasoning) message.reasoning_content = reasoning;
  if (toolCalls.size) message.tool_calls = [...toolCalls.values()];

  return {
    id: id || "chatcmpl-aggregated",
    object: "chat.completion",
    created: created || Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: finish || "stop" }],
    usage,
  };
}

export function keepaliveJson(promise: Promise<unknown>): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const timer = setInterval(() => {
        try {
          controller.enqueue(enc.encode(" "));
        } catch {}
      }, 15000);
      try {
        const obj = await promise;
        clearInterval(timer);
        controller.enqueue(enc.encode(JSON.stringify(obj)));
      } catch (e) {
        clearInterval(timer);
        controller.enqueue(
          enc.encode(
            JSON.stringify({
              error: { message: String(e), type: "proxy_error" },
            }),
          ),
        );
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/json" },
  });
}
