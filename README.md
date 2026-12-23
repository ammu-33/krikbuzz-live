# Krikbuzz Live
Real-time cricket match centre: Node.js, `ws`, built-in SQLite, plain HTML/JS.

## Run
    npm install
    cp .env.example .env      # set JWT_SECRET and admin login
    node --env-file=.env server/index.js
Open http://localhost:3000. Tests: `npm test`. 50-client check: `npm run load -- https://your-link`

## Map
| File | Job |
|---|---|
| server/cricket.js | scoring rules (pure functions) |
| server/match.js | ball simulator, saving, settling predictions |
| server/app.js | REST API, roles, rate limits |
| server/realtime.js | WebSocket fan-out and replay |
| server/ai.js | commentary, moderation, Q&A, summary |
| server/auth.js | password hashing and tokens |
| public/ | mobile-first web page |

## Assumptions
- WebSocket URL is `/ws?matchId=<id>&since=<seq>`.
- Overs are numbered from 1 in the API.

## Known limits
- One server instance (no Redis pub/sub yet).
- SQLite needs a persistent disk, or data is lost on restart.
- Rate limits and the innings summary are held in memory.
