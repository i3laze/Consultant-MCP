import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { readSettings, writeSettings } from '../config.js';
import { linkPort } from '../linkserver.js';
import { PICK_FROM, PICK_TO, parseDynamicRange, parseExcludedRanges, pickPort } from '../portpick.js';

const NETSH_EXCLUDED = `
Protocol tcp Port Exclusion Ranges

Start Port    End Port
----------    --------
      5357        5357
     47001       47001
     50000       50059     *

* - Administered port exclusions.
`;

test('netsh output is parsed into ranges', () => {
  assert.deepEqual(parseExcludedRanges(NETSH_EXCLUDED), [
    { from: 5357, to: 5357 },
    { from: 47001, to: 47001 },
    { from: 50000, to: 50059 },
  ]);
  assert.deepEqual(parseDynamicRange('Start Port      : 49152\nNumber of Ports : 16384\n'), { from: 49152, to: 65535 });
  assert.deepEqual(parseDynamicRange('Start Port : 1025\nNumber of Ports : 64511'), { from: 1025, to: 65535 });
});

test('a picked port is in range, outside the blocked ranges and free', async () => {
  // A dynamic range moved down to 30000 leaves 20000..29999; 25000..25009 is reserved; 20001 is taken.
  const blocked = [{ from: 30000, to: 65535 }, { from: 25000, to: 25009 }];
  const seq = [
    (40000 - PICK_FROM) / (PICK_TO - PICK_FROM + 1), // blocked: dynamic range
    (25005 - PICK_FROM) / (PICK_TO - PICK_FROM + 1), // blocked: reserved
    (20001 - PICK_FROM) / (PICK_TO - PICK_FROM + 1), // in use
    (21234 - PICK_FROM) / (PICK_TO - PICK_FROM + 1),
  ];
  let i = 0;
  const port = await pickPort(blocked, async (p) => p !== 20001, () => seq[i++]);
  assert.equal(port, 21234);
});

test('no free port is an error, not a guess', async () => {
  await assert.rejects(pickPort([{ from: 0, to: 65535 }], async () => true, Math.random), /No free port/);
});

test('settings are per installation and keep the other keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consultant-mcp-test-'));
  const prev = process.env.CONSULTANT_MCP_CONFIG;
  const prevPort = process.env.CONSULTANT_MCP_LINK_PORT;
  process.env.CONSULTANT_MCP_CONFIG = path.join(dir, 'settings.json');
  try {
    assert.deepEqual(readSettings(), {}); // the per-user file of old versions is not read for another config file
    writeSettings({ bases: ['D:\\Consultant'], link_port: 31234 });
    writeSettings({ feedback: 'local' });
    assert.deepEqual(readSettings(), { bases: ['D:\\Consultant'], link_port: 31234, feedback: 'local' });

    delete process.env.CONSULTANT_MCP_LINK_PORT;
    assert.equal(linkPort(), 31234);
    process.env.CONSULTANT_MCP_LINK_PORT = '40001';
    assert.equal(linkPort(), 40001); // the environment wins
    process.env.CONSULTANT_MCP_LINK_PORT = '0';
    assert.equal(linkPort(), 0);

    // Settings of old versions used "roots"; junk values are dropped.
    fs.writeFileSync(process.env.CONSULTANT_MCP_CONFIG, JSON.stringify({ roots: ['C:\\K', 7], link_port: 'x', feedback: 'mail' }));
    assert.deepEqual(readSettings(), { bases: ['C:\\K'] });
  } finally {
    if (prev === undefined) delete process.env.CONSULTANT_MCP_CONFIG;
    else process.env.CONSULTANT_MCP_CONFIG = prev;
    if (prevPort === undefined) delete process.env.CONSULTANT_MCP_LINK_PORT;
    else process.env.CONSULTANT_MCP_LINK_PORT = prevPort;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
