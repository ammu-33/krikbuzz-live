# Krikbuzz Live
Real-time cricket match centre with a simulated match. Node.js, `ws`, built-in SQLite, plain HTML/JS.
Design notes: [ARCHITECTURE.md](ARCHITECTURE.md).

## Setup
Needs Node.js 22.13 or later.

    npm install
    cp .env.example .env      # then edit .env
    node --env-file=.env server/index.js

Open http://localhost:3000. The server will not start until `JWT_SECRET`, `ADMIN_EMAIL` and
`ADMIN_PASSWORD` are changed from their `change-me` placeholders.

| Variable | Meaning |
|---|---|
| JWT_SECRET | long random string that signs login tokens |
| ADMIN_EMAIL, ADMIN_PASSWORD | admin account, created or updated at startup |
| PORT, DB_PATH | port and SQLite file |
| TICK_MS | milliseconds between balls |
| LLM_BASE_URL, LLM_API_KEY, LLM_MODEL | optional AI commentary (OpenAI-compatible); leave blank to use templates |

## Test logins (local demo only)
| Role | Email | Password | How to create |
|---|---|---|---|
| Admin | admin@example.com | LocalDemo#2026 | put these in `.env` before starting |
| Fan | fan@example.com | fan-demo-123 | use "Sign up" on the page |

A public deployment must use a different admin password.

## Tests
    npm test                               # 11 automated tests
    npm run load -- http://localhost:3000  # 50 live clients; the server must be running

## API
| Method | Path | Access |
|---|---|---|
| GET | /api/health | public |
| POST | /api/auth/signup, /api/auth/login | public |
| GET | /api/matches | public |
| GET | /api/matches/demo/balls?since=N | public |
| GET | /api/matches/demo/leaderboard | public |
| GET | /api/matches/demo/chat | public |
| POST | /api/matches/demo/chat | logged in |
| POST | /api/matches/demo/predictions | logged in |
| POST | /api/matches/demo/ask | public |
| POST | /api/matches/demo/simulate | admin |

WebSocket: `/ws?matchId=demo&since=<seq>`. Overs are numbered from 1 in the API.

## Feature status
| Feature | Status |
|---|---|
| Ball-by-ball simulated match and scorecard | Working, tested |
| Live updates and replay after reconnect | Working, tested |
| Sign up, login, admin role | Working, tested |
| Over predictions and leaderboard | Working, tested |
| Chat with word filter and rate limit | Working, tested (small word list) |
| Match Q&A with refusal | Working, tested (keyword rules, not an AI model) |
| Innings summary | Built; no dedicated test |
| AI commentary | Tested with a fake provider only |
| Web page | Built; no automated browser test |

## Known limits
- One server instance (no shared message bus).
- SQLite needs a persistent disk, or data is lost on restart.
- Rate limits and the innings summary are held in memory.
- Behind a proxy, IP-based rate limits are shared by all visitors.
- A prediction for an over that is never bowled stays unscored.

## AI usage log
| Tool | Used for |
|---|---|
| [FILL IN: tool name] | [FILL IN: what it wrote or helped with, and what you changed or checked] |
| Claude (claude.ai), 26 Dec 2026 | Reviewed the code; ran the tests and a local 50-client check; fixed a crash on a malformed WebSocket address and a player-name matching bug, with a test for each; wrote this README and ARCHITECTURE.md |
