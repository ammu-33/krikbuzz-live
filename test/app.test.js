import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { WebSocket } from 'ws';
import { createApp } from '../server/app.js';
import { points, scorecard, bucketFor } from '../server/cricket.js';
import { numbersAreGrounded, answerQuestion, REFUSAL } from '../server/ai.js';
import { readToken, createToken } from '../server/auth.js';

let app, base, fan, admin;
const api = async (path, body, token) => {
  const res = await fetch(base + path, { method: body ? 'POST' : 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
// Connect and collect messages.
const socket = (query) => new Promise((resolve) => {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?${query}`);
  const got = [];
  ws.on('message', (m) => got.push(JSON.parse(m)));
  ws.on('open', () => resolve({ ws, got }));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  app = createApp({ adminEmail: 'a@x.com', adminPassword: 'admin123' });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://localhost:${app.server.address().port}`;
  fan = (await api('/api/auth/signup', { email: 'f@x.com', password: 'secret1', name: 'Fan', role: 'admin' })).data;
  admin = (await api('/api/auth/login', { email: 'a@x.com', password: 'admin123' })).data;
});
after(() => app.close());

test('health and auth', async () => {
  assert.deepEqual((await api('/api/health')).data, { status: 'ok' });
  assert.equal(fan.user.role, 'fan', 'signup must ignore a role sent by the client');
  assert.equal((await api('/api/auth/login', { email: 'f@x.com', password: 'nope' })).status, 401);
  assert.equal(readToken(createToken(1, 'a'), 'b'), null);
});

test('simulate is admin only', async () => {
  assert.equal((await api('/api/matches/demo/simulate', {})).status, 401);
  assert.equal((await api('/api/matches/demo/simulate', {}, fan.token)).status, 403);
  assert.equal((await api('/api/matches/demo/simulate', {}, admin.token)).status, 200);
});

test('live balls arrive in order and reconnect replays the missed ones', async () => {
  const first = await socket('matchId=demo&since=0');
  app.tick('demo'); await wait(50);
  const lastSeen = first.got.at(-1).seq;
  first.ws.close();
  app.tick('demo'); app.tick('demo');
  const second = await socket(`matchId=demo&since=${lastSeen}`);
  app.tick('demo'); await wait(50);
  assert.deepEqual(second.got.map((m) => m.seq), [lastSeen + 1, lastSeen + 2, lastSeen + 3]);
  assert.ok(second.got.every((m) => m.type === 'ball'));
  assert.equal((await api(`/api/matches/demo/balls?since=${lastSeen}`)).data.balls.length, 3);
  second.ws.close();
});

test('predictions lock, block doubles, and get scored', async () => {
  const [match] = (await api('/api/matches')).data.matches;
  const { innings, over } = match.openOver;
  const send = (o) => api('/api/matches/demo/predictions', { innings, over: o, bucket: '6-10' }, fan.token);
  assert.equal((await send(over - 1)).status, 409, 'started over is locked');
  assert.equal((await send(over)).status, 201);
  assert.equal((await send(over)).status, 409, 'no double prediction');
  let ball;
  do { ball = app.tick('demo'); } while (!(ball.over === over && (ball.overEnd || ball.inningsEnd)));
  const runs = app.engine.gameBalls('demo', ball.game)
    .filter((b) => b.over === over && b.innings === innings).reduce((s, b) => s + b.runs + b.extraRuns, 0);
  const [row] = (await api('/api/matches/demo/leaderboard')).data.leaderboard;
  assert.equal(row.points, points('6-10', bucketFor(runs)));
});

test('chat: broadcast, moderation 422, rate limit 429', async () => {
  const c = await socket('matchId=demo');
  const say = (text) => api('/api/matches/demo/chat', { text }, fan.token);
  assert.equal((await say('great shot')).status, 201);
  assert.equal((await say('you idiot')).status, 422);
  for (let i = 0; i < 3; i++) await say(`go ${i}`);
  assert.equal((await say('sixth message')).status, 429);
  await wait(50);
  assert.equal(c.got.filter((m) => m.type === 'chat').length, 4);
  c.ws.close();
});

test('ask answers from data and refuses the rest', async () => {
  const q = async (question) => (await api('/api/matches/demo/ask', { question })).data.answer;
  assert.match(await q('Who is the top scorer?'), /top scorer with \d+ runs/);
  assert.equal(await q('Who will win?'), REFUSAL);
  assert.equal(await q('What is the pitch like?'), REFUSAL);
  assert.equal(await q('How many runs has Kohli scored?'), REFUSAL, 'not playing: must refuse');
  assert.match(await q("What's the score?"), /^The score is \d+\/\d+/);
});

test('a whole match plays correctly, then loops with seq still rising', () => {
  let ball, previous = 0, games = new Set();
  for (let i = 0; i < 800; i++) {
    ball = app.tick('demo');
    assert.ok(ball.seq > previous);
    previous = ball.seq;
    games.add(ball.game);
    assert.ok(ball.score.wickets <= 10);
    assert.ok(Number(ball.score.overs) <= 20);
    assert.ok(ball.batter && ball.bowler);
  }
  assert.ok(games.size > 1);
});

test('rules: wides are not legal balls; invented numbers are caught', () => {
  const card = scorecard([{ runs: 0, extra: 'wide', extraRuns: 1, batter: 'a', bowler: 'b' },
    { runs: 4, extra: null, extraRuns: 0, batter: 'a', bowler: 'b' }]);
  assert.deepEqual([card.runs, card.overs], [5, '0.1']);
  assert.equal(numbersAreGrounded('He has 4 runs', { runs: 4 }), true);
  assert.equal(numbersAreGrounded('He has 50 runs', { runs: 4 }), false);
});

test('a slow AI never delays the ball, and bad AI numbers are dropped', async () => {
  // A fake AI provider on this machine that answers slowly.
  let reply = 'What a lovely stroke!';
  const fake = createServer((req, res) => setTimeout(() =>
    res.end(JSON.stringify({ choices: [{ message: { content: reply } }] })), 300));
  await new Promise((r) => fake.listen(0, r));
  const ai = createApp({ llmAlways: true, llm: { baseUrl: `http://localhost:${fake.address().port}`, apiKey: 'k', model: 'm' } });
  const start = Date.now();
  const ball = ai.tick('demo');
  assert.ok(Date.now() - start < 100);
  await wait(500);
  assert.equal(ai.engine.last('demo').commentary, reply);
  reply = 'That is his 99th run!';
  ai.tick('demo'); await wait(500);
  assert.notEqual(ai.engine.last('demo').commentary, reply);
  assert.equal(ball.seq, 1);
  ai.close(); fake.close();
});

test('a malformed WebSocket address does not crash the server', async () => {
  const { connect } = await import('node:net');
  await new Promise((resolve) => {
    const s = connect(app.server.address().port, 'localhost', () =>
      s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'));
    s.on('error', () => {});
    s.on('close', resolve);
    s.resume();
  });
  assert.equal((await api('/api/health')).status, 200);
});

test('a player name inside another word is not a match', () => {
  const card = { batters: { Om: 7 }, bowlers: {} };
  assert.equal(answerQuestion('how many runs came from boundaries', card), REFUSAL);
  assert.equal(answerQuestion('how many runs has Om scored', card), 'Om has 7 runs.');
});
