// Shared SSE decoder for provider responses and the browser workspace.
export async function* readEvents(body: ReadableStream<Uint8Array>, maxBytes = 1024 * 1024) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", data: string[] = [], event = "message", bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new Error("Stream exceeds size limit");
      buffer += decoder.decode(chunk.value, { stream: true });
      let next: number;
      while ((next = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, next).replace(/\r$/, "");
        buffer = buffer.slice(next + 1);
        if (!line) {
          if (data.length) yield { event, data: data.join("\n") };
          data = []; event = "message";
        } else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        else if (line.startsWith("event:")) event = line.slice(6).trim();
      }
    }
    // A complete stream must terminate each event with an empty line.
    if (buffer.trim() || data.length) throw new Error("Incomplete stream");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
