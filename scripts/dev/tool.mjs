// Call one tool of the built server and print the answer.
//   node scripts/dev/tool.mjs <tool> '<json arguments>' [maxChars]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [name, json = '{}', max = '4000'] = process.argv.slice(2);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/server.js'],
  env: { ...process.env, CONSULTANT_MCP_LINK_PORT: process.env.CONSULTANT_MCP_LINK_PORT ?? '47816' },
});
const client = new Client({ name: 'dev', version: '0' });
await client.connect(transport);
const t0 = performance.now();
const r = await client.callTool({ name, arguments: JSON.parse(json) }, undefined, { timeout: 600_000 });
const text = r.content.map((c) => c.text).join('\n');
console.log(`${r.isError ? 'ERROR ' : ''}${Math.round(performance.now() - t0)} ms, ${text.length} chars`);
console.log(text.slice(0, Number(max)));
await client.close();
