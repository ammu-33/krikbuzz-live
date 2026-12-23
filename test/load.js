// Usage: node test/load.js https://your-live-link   (default: local server)
// Opens 50 fans and measures how far apart they receive the same ball.
import { WebSocket } from 'ws';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/^http/, 'ws').replace(/\/$/, '');
const CLIENTS = 50;
const arrivals = new Map(); // seq -> arrival times

const sockets = Array.from({ length: CLIENTS }, () => {
  const ws = new WebSocket(`${base}/ws?matchId=demo`);
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'ball') arrivals.set(m.seq, [...(arrivals.get(m.seq) ?? []), Date.now()]);
  });
  ws.on('error', (e) => console.error(e.message));
  return ws;
});

setTimeout(() => {
  const rows = [...arrivals.values()].slice(1, -1); // skip partly received first and last
  const complete = rows.filter((t) => t.length === CLIENTS).length;
  const spread = Math.max(...rows.map((t) => Math.max(...t) - Math.min(...t)));
  console.log(`balls: ${rows.length}, reached all ${CLIENTS}: ${complete}, worst spread: ${spread} ms`);
  sockets.forEach((s) => s.close());
  process.exit(rows.length && complete === rows.length && spread < 1000 ? 0 : 1);
}, 16_000);
