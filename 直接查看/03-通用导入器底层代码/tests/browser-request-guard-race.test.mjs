import assert from 'node:assert/strict';
import test from 'node:test';

import { installBrowserRequestGuard } from '../src/import-core/security/browser-request-guard.mjs';

test('an already-settled allowed request is not reclassified as blocked', async () => {
  let pausedHandler;
  const commands = [];
  const client = {
    async send(command, params = {}) {
      commands.push({ command, params });
      if (command === 'Fetch.continueRequest') throw new Error('CDP Fetch.continueRequest: Invalid InterceptionId.');
      if (command === 'Fetch.failRequest') throw new Error('CDP Fetch.failRequest: Invalid InterceptionId.');
    },
    onEvent(event, handler) {
      assert.equal(event, 'Fetch.requestPaused');
      pausedHandler = handler;
      return () => {};
    },
  };

  const guard = await installBrowserRequestGuard(client, { mode: 'sensitive-auth-only' });
  await assert.doesNotReject(() => pausedHandler({
    requestId: 'settled-1',
    request: { url: 'https://www.cassina.com/asset.jpg', method: 'GET' },
    resourceType: 'Image',
  }));
  await guard.drain();

  assert.equal(guard.stats.allowed.length, 1);
  assert.equal(guard.stats.blocked.length, 0);
  assert.equal(commands.filter(({ command }) => command === 'Fetch.failRequest').length, 0);
  await guard.close();
});

test('an already-settled blocked request remains blocked without crashing', async () => {
  let pausedHandler;
  const client = {
    async send(command) {
      if (command === 'Fetch.failRequest') throw new Error('CDP Fetch.failRequest: Invalid InterceptionId.');
    },
    onEvent(_event, handler) {
      pausedHandler = handler;
      return () => {};
    },
  };

  const guard = await installBrowserRequestGuard(client, { mode: 'sensitive-auth-only' });
  await assert.doesNotReject(() => pausedHandler({
    requestId: 'settled-auth-1',
    request: { url: 'https://accounts.google.com/signin', method: 'GET' },
    resourceType: 'Document',
  }));
  await guard.drain();

  assert.equal(guard.stats.blocked.length, 1);
  assert.match(guard.stats.blocked[0].reason, /Sensitive account/);
  await guard.close();
});
