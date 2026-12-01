#!/usr/bin/env node
// stdio entry point: what desktop clients and coding agents launch.
// IMPORTANT: never write to stdout (console.log) in a stdio server; stdout carries
// the protocol. Use console.error for logs.
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";

async function main() {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  console.error("notes MCP server running on stdio");
}

main().catch((err) => {
  console.error("fatal:", err);
  process.exit(1);
});
