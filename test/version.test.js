'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');

test('every connection is told the client-files version, so stale pages can reload', async () => {
  const { server, io } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const versionOf = () => new Promise((resolve) => {
    const s = connect(url, { forceNew: true });
    s.on('version', (v) => { s.close(); resolve(v); });
  });
  const [a, b] = await Promise.all([versionOf(), versionOf()]);
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.equal(a, b, 'same files, same version');
  const common = await (await fetch(`${url}/js/common.js`)).text();
  assert.ok(common.includes("socket.on('version'"), 'pages listen for it');
  io.close();
  server.close();
});
