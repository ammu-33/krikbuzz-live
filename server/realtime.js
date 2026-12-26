// WebSocket fan-out, plus replay of missed balls on reconnect.
import { WebSocketServer } from 'ws';

export function createRealtime(server, engine, matchIds) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  server.on('upgrade', (req, socket, head) => {
    let url;
    // A malformed address must not crash the server.
    try { url = new URL(req.url, 'http://localhost'); } catch { return socket.destroy(); }
    const matchId = url.searchParams.get('matchId');
    if (url.pathname !== '/ws' || !matchIds.includes(matchId)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.matchId = matchId;
      ws.alive = true;
      ws.on('pong', () => { ws.alive = true; });
      ws.on('error', () => {});
      if (url.searchParams.has('since')) {
        const seq = Number(url.searchParams.get('since')) || 0;
        for (const ball of engine.since(matchId, seq)) ws.send(JSON.stringify(ball));
      }
    });
  });

  // Drop connections that stopped answering.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 30_000);
  heartbeat.unref();

  return {
    broadcast(matchId, message) {
      const text = JSON.stringify(message);
      for (const ws of wss.clients) {
        if (ws.matchId === matchId && ws.readyState === ws.OPEN) ws.send(text);
      }
    },
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
