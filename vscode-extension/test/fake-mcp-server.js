// A tiny MCP server over stdio for tests: 3 tools across two pages, one returns an image.
const readline = require("readline");
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
rl.on("line", (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
  if (m.method === "tools/list") {
    if (!m.params || !m.params.cursor) {
      return send({ jsonrpc: "2.0", id: m.id, result: { tools: [
        { name: "measure_part", description: "Measure a part volume", inputSchema: { type: "object", properties: { part: { type: "string" } }, required: ["part"] } },
        { name: "render.preview", description: "Render a preview image", inputSchema: { type: "object", properties: {} } },
      ], nextCursor: "p2" } });
    }
    return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "fail_tool", description: "Always errors", inputSchema: { type: "object", properties: {} } }] } });
  }
  if (m.method === "tools/call") {
    const n = m.params.name;
    if (n === "measure_part") return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `volume of ${m.params.arguments.part}: 1234 mm3` }] } });
    if (n === "render.preview") return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "rendered" }, { type: "image", data: PNG, mimeType: "image/png" }] } });
    return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "boom" }], isError: true } });
  }
});
