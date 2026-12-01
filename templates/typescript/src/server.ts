// Notes MCP server: a minimal but complete template.
// Shows the three MCP primitives: tools, resources (static + template) and prompts.
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { NoteStore, type Note } from "./store.js";

const NoteSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  tags: z.array(z.string()),
});

function errorResult(message: string) {
  // Tool failures the model can fix (bad input, missing item) are returned as
  // isError results, not thrown, so the model sees the message and can retry.
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

function noteResult(note: Note) {
  return { content: [{ type: "text" as const, text: JSON.stringify(note) }], structuredContent: note };
}

/** Build a fresh server. A factory makes tests and multi-session HTTP hosting easy. */
export function createServer(store = new NoteStore()): McpServer {
  const server = new McpServer(
    { name: "notes", version: "0.1.0" },
    { instructions: "A small note store. Use search_notes before add_note to avoid duplicates." },
  );

  server.registerTool(
    "add_note",
    {
      title: "Add note",
      description: "Create a note and return it with its new id.",
      inputSchema: z.object({
        title: z.string().describe("Short title, up to 200 characters"),
        body: z.string().describe("Note text, up to 20,000 characters"),
        tags: z.array(z.string()).optional().describe("Optional lowercase tags"),
      }),
      outputSchema: NoteSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ title, body, tags }) => {
      try {
        return noteResult(store.add(title, body, tags ?? []));
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    "search_notes",
    {
      title: "Search notes",
      description: "Find notes whose title or body contains the query words, best matches first.",
      inputSchema: z.object({
        query: z.string().describe("Words to look for; empty lists notes"),
        limit: z.number().int().min(1).max(50).default(5),
        tag: z.string().optional().describe("Only return notes with this tag"),
      }),
      outputSchema: z.object({ notes: z.array(NoteSchema) }),
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit, tag }) => {
      const notes = store.search(query, limit, tag);
      const structuredContent = { notes };
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete note",
      description: "Delete a note by id.",
      inputSchema: z.object({ note_id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ note_id }) =>
      store.delete(note_id)
        ? { content: [{ type: "text" as const, text: `deleted note ${note_id}` }] }
        : errorResult(`note ${note_id} does not exist`),
  );

  server.registerResource(
    "notes-index",
    "notes://index",
    { title: "All notes", description: "A Markdown list of all notes", mimeType: "text/markdown" },
    async (uri) => ({
      contents: [{
        uri: uri.href,
        mimeType: "text/markdown",
        text: store.all().map((n) => `- [${n.id}] ${n.title}`).join("\n") || "No notes yet.",
      }],
    }),
  );

  server.registerResource(
    "note",
    new ResourceTemplate("notes://{note_id}", {
      list: async () => ({
        resources: store.all().map((n) => ({ uri: `notes://${n.id}`, name: n.title, mimeType: "text/markdown" })),
      }),
    }),
    { title: "Note", description: "One note rendered as Markdown", mimeType: "text/markdown" },
    async (uri, { note_id }) => {
      const note = store.get(String(note_id));
      if (!note) throw new Error(`note ${note_id} does not exist`);
      const tags = note.tags.length ? `\n\nTags: ${note.tags.join(", ")}` : "";
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: `# ${note.title}\n\n${note.body}${tags}` }] };
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize notes",
      description: "Ask the model to summarize what the notes say about a topic.",
      argsSchema: z.object({ topic: z.string() }),
    },
    ({ topic }) => ({
      messages: [{
        role: "user" as const,
        content: {
          type: "text" as const,
          text: `Use the search_notes tool to find notes about '${topic}'. Summarize them in five bullet points, citing note ids like [3]. Point out disagreements.`,
        },
      }],
    }),
  );

  return server;
}
