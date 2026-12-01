import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createServer } from "../src/server.js";
import { NoteStore } from "../src/store.js";

async function connect(store = new NoteStore()) {
  const server = createServer(store);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, store, close: () => client.close() };
}

function text(result: { content?: unknown }) {
  return (result.content as Array<{ type: string; text?: string }>).map((c) => c.text ?? "").join("");
}

test("lists tools with schemas and annotations", async () => {
  const { client, close } = await connect();
  const { tools } = await client.listTools();
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(byName).sort(), ["add_note", "delete_note", "search_notes"]);
  assert.deepEqual((byName.add_note.inputSchema as { required: string[] }).required.sort(), ["body", "title"]);
  assert.equal(byName.search_notes.annotations?.readOnlyHint, true);
  assert.ok(byName.add_note.outputSchema);
  await close();
});

test("add then search", async () => {
  const { client, close } = await connect();
  const created = await client.callTool({ name: "add_note", arguments: { title: "Deploy", body: "Deploy on Tuesdays", tags: ["Ops"] } });
  assert.ok(!created.isError);
  assert.deepEqual((created.structuredContent as { tags: string[] }).tags, ["ops"]);
  const found = await client.callTool({ name: "search_notes", arguments: { query: "tuesdays" } });
  const notes = (found.structuredContent as { notes: Array<{ title: string }> }).notes;
  assert.deepEqual(notes.map((n) => n.title), ["Deploy"]);
  await close();
});

test("anticipated failures come back as isError results", async () => {
  const { client, close } = await connect();
  const bad = await client.callTool({ name: "add_note", arguments: { title: "  ", body: "x" } });
  assert.equal(bad.isError, true);
  assert.match(text(bad), /title must not be empty/);
  const missing = await client.callTool({ name: "delete_note", arguments: { note_id: "999" } });
  assert.equal(missing.isError, true);
  await close();
});

test("schema validation rejects wrong argument types", async () => {
  const { client, close } = await connect();
  let failed = false;
  try {
    const r = await client.callTool({ name: "search_notes", arguments: { query: "x", limit: 500 } });
    failed = r.isError === true;
  } catch {
    failed = true;
  }
  assert.ok(failed, "limit above 50 must be rejected");
  await close();
});

test("resources: static index and template", async () => {
  const store = new NoteStore();
  store.add("First", "hello", ["a"]);
  const { client, close } = await connect(store);
  const index = await client.readResource({ uri: "notes://index" });
  assert.match((index.contents[0] as { text: string }).text, /\[1\] First/);
  const { resourceTemplates } = await client.listResourceTemplates();
  assert.ok(resourceTemplates.some((t) => t.uriTemplate === "notes://{note_id}"));
  const note = await client.readResource({ uri: "notes://1" });
  assert.match((note.contents[0] as { text: string }).text, /^# First/);
  await close();
});

test("prompt", async () => {
  const { client, close } = await connect();
  const { prompts } = await client.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name), ["summarize_notes"]);
  const got = await client.getPrompt({ name: "summarize_notes", arguments: { topic: "deploys" } });
  assert.match((got.messages[0].content as { text: string }).text, /deploys/);
  await close();
});

test("store rules", () => {
  const s = new NoteStore();
  assert.throws(() => s.search("x", 0));
  assert.throws(() => s.add("t".repeat(201), "b"));
  assert.equal(s.add("A", "b").id, "1");
});

test("typescript compiles without errors", () => {
  const r = spawnSync("npx", ["tsc", "-p", "tsconfig.json", "--noEmit"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("stdio end to end (spawns the real entry point)", async () => {
  const transport = new StdioClientTransport({ command: "npx", args: ["tsx", "src/index.ts"] });
  const client = new Client({ name: "stdio-test", version: "1.0.0" });
  await client.connect(transport);
  const r = await client.callTool({ name: "add_note", arguments: { title: "Over stdio", body: "works" } });
  assert.equal((r.structuredContent as { id: string }).id, "1");
  await client.close();
});
