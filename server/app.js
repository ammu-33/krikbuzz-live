// REST API, roles and rate limits.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createEngine, TEAMS } from './match.js';
import { createRealtime } from './realtime.js';
import { hashPassword, checkPassword, createToken, readToken } from './auth.js';
import { isAbusive, answerQuestion, llmCommentary } from './ai.js';
import { BUCKETS } from './cricket.js';

const MATCHES = ['demo'];
const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT, password TEXT, role TEXT);
  CREATE TABLE IF NOT EXISTS balls (match_id TEXT, seq INTEGER, game INTEGER, data TEXT, PRIMARY KEY (match_id, seq));
  CREATE TABLE IF NOT EXISTS predictions (id INTEGER PRIMARY KEY, user_id INTEGER, match_id TEXT, game INTEGER,
    innings INTEGER, over_no INTEGER, bucket TEXT, points INTEGER,
    UNIQUE (user_id, match_id, game, innings, over_no));
  CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY, match_id TEXT, name TEXT, text TEXT);
`;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function limiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) throw new HttpError(429, 'Too many requests. Please slow down.');
    hits.set(key, [...recent, now]);
  };
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 10_000) throw new HttpError(413, 'Request too large');
  }
  try { return JSON.parse(text || '{}') ?? {}; } catch { throw new HttpError(400, 'Invalid JSON'); }
}

export function createApp({ dbPath = ':memory:', secret = randomBytes(32).toString('hex'),
  adminEmail, adminPassword, llm, llmAlways = false } = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  if (adminEmail && adminPassword) {
    db.prepare(`INSERT INTO users (email, name, password, role) VALUES (?, 'Admin', ?, 'admin')
      ON CONFLICT(email) DO UPDATE SET password = excluded.password, role = 'admin'`)
      .run(adminEmail.toLowerCase(), hashPassword(adminPassword));
  }
  const engine = createEngine(db);
  const summaries = new Map();
  const authLimit = limiter(20, 60_000);
  const chatLimit = limiter(5, 10_000);
  const askLimit = limiter(20, 60_000);
  let closed = false;
  let realtime;

  function tick(matchId) {
    const { ball, scored, summary } = engine.tick(matchId);
    if (ball.innings === 1 && ball.over === 1) summaries.delete(matchId);
    realtime.broadcast(matchId, ball);
    if (scored) realtime.broadcast(matchId, { type: 'leaderboard', leaderboard: leaderboard(matchId) });
    if (summary) {
      summaries.set(matchId, summary);
      realtime.broadcast(matchId, { type: 'summary', ...summary });
    }
    // The AI runs afterwards, so it never delays the ball.
    if (llm && (llmAlways || ball.wicket || ball.runs >= 4)) {
      llmCommentary(llm, ball).then((text) => {
        if (!text || closed) return;
        engine.save(matchId, { ...ball, commentary: text });
        realtime.broadcast(matchId, { type: 'commentary', ballSeq: ball.seq, text });
      });
    }
    return ball;
  }

  const leaderboard = (matchId) => db.prepare(`SELECT u.name, SUM(p.points) AS points
    FROM predictions p JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ? AND p.points IS NOT NULL
    GROUP BY u.id ORDER BY points DESC, u.name LIMIT 10`).all(matchId);

  function requireUser(req) {
    const token = (req.headers.authorization ?? '').replace('Bearer ', '');
    const id = readToken(token, secret);
    const user = id && db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(id);
    if (!user) throw new HttpError(401, 'Please log in');
    return user;
  }

  const session = ({ id, email, name, role }) =>
    ({ token: createToken(id, secret), user: { id, email, name, role } });

  async function route(req, url) {
    const path = url.pathname;
    const post = req.method === 'POST';
    const body = post ? await readBody(req) : {};

    if (path === '/api/health') return [200, { status: 'ok' }];

    if (post && (path === '/api/auth/signup' || path === '/api/auth/login')) {
      authLimit(req.socket.remoteAddress);
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const find = () => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (path.endsWith('login')) {
        const user = find();
        if (!user || !checkPassword(password, user.password)) throw new HttpError(401, 'Wrong email or password');
        return [200, session(user)];
      }
      const name = String(body.name ?? '').trim().slice(0, 40);
      if (!name || !email.includes('@') || password.length < 6) {
        throw new HttpError(400, 'Enter a name, a valid email and a password of 6+ characters');
      }
      if (find()) throw new HttpError(409, 'That email is already registered');
      db.prepare("INSERT INTO users (email, name, password, role) VALUES (?, ?, ?, 'fan')")
        .run(email, name, hashPassword(password));
      return [201, session(find())];
    }

    if (path === '/api/matches') {
      return [200, { matches: MATCHES.map((id) => {
        const last = engine.last(id);
        const open = engine.openOver(id);
        return {
          id, teams: TEAMS, lastSeq: last?.seq ?? 0,
          score: last ? { ...last.score, innings: last.innings } : null,
          openOver: open && { innings: open.innings, over: open.over },
          summary: summaries.get(id) ?? null,
        };
      }) }];
    }

    const [, matchId, action] = path.match(/^\/api\/matches\/([\w-]+)\/(\w+)$/) ?? [];
    if (!MATCHES.includes(matchId)) throw new HttpError(404, 'Not found');

    if (action === 'balls' && !post) {
      return [200, { balls: engine.since(matchId, Number(url.searchParams.get('since')) || 0) }];
    }
    if (action === 'leaderboard' && !post) return [200, { leaderboard: leaderboard(matchId) }];
    if (action === 'simulate' && post) {
      if (requireUser(req).role !== 'admin') throw new HttpError(403, 'Admins only');
      return [200, tick(matchId)];
    }
    if (action === 'predictions' && post) {
      const user = requireUser(req);
      const open = engine.openOver(matchId);
      if (!BUCKETS.includes(body.bucket)) throw new HttpError(400, 'Pick 0-5, 6-10 or 11+');
      if (!open || body.innings !== open.innings || body.over !== open.over) {
        throw new HttpError(409, 'Predictions for that over are closed');
      }
      const { changes } = db.prepare(`INSERT OR IGNORE INTO predictions
        (user_id, match_id, game, innings, over_no, bucket) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(user.id, matchId, open.game, open.innings, open.over, body.bucket);
      if (!changes) throw new HttpError(409, 'You already predicted this over');
      return [201, { over: open.over, bucket: body.bucket }];
    }
    if (action === 'chat' && !post) {
      const rows = db.prepare('SELECT id, name, text FROM chat WHERE match_id = ? ORDER BY id DESC LIMIT 50').all(matchId);
      return [200, { messages: rows.reverse() }];
    }
    if (action === 'chat' && post) {
      const user = requireUser(req);
      chatLimit(user.id);
      const text = String(body.text ?? '').trim();
      if (!text || text.length > 200) throw new HttpError(400, 'Message must be 1 to 200 characters');
      if (isAbusive(text)) throw new HttpError(422, 'Please keep the chat friendly');
      const { lastInsertRowid } = db.prepare('INSERT INTO chat (match_id, name, text) VALUES (?, ?, ?)')
        .run(matchId, user.name, text);
      const message = { type: 'chat', id: Number(lastInsertRowid), name: user.name, text };
      realtime.broadcast(matchId, message);
      return [201, message];
    }
    if (action === 'ask' && post) {
      askLimit(req.socket.remoteAddress);
      const question = String(body.question ?? '').slice(0, 200);
      return [200, { answer: answerQuestion(question, engine.card(matchId)) }];
    }
    throw new HttpError(404, 'Not found');
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const file = FILES[url.pathname];
      if (file) {
        const content = await readFile(new URL(`../public/${file[0]}`, import.meta.url));
        res.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8` });
        return res.end(content);
      }
      const [status, data] = await route(req, url);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    } catch (error) {
      if (!error.status) console.error(error);
      res.writeHead(error.status ?? 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error.status ? error.message : 'Something went wrong' }));
    }
  });
  realtime = createRealtime(server, engine, MATCHES);

  function close() {
    closed = true;
    realtime.close();
    server.close();
    server.closeAllConnections();
    db.close();
  }

  return { server, engine, tick, close };
}
