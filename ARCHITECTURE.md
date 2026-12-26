# Architecture

## Diagram
```mermaid
flowchart LR
  B[Browser: public/] -- REST --> A[app.js: routes, roles, limits]
  B <-- WebSocket --> R[realtime.js]
  T[timer or admin simulate] --> A
  A --> M[match.js: simulator]
  M --> C[cricket.js: scoring rules]
  M --> D[(SQLite)]
  A --> D
  A --> R
  R -- replay missed balls --> M
  A --> I[ai.js: Q&A, moderation]
  A -. optional, after the ball .-> L[AI provider]
```

## One ball
1. A timer (or the admin) calls `tick`.
2. The engine reads the last ball, picks an outcome, updates the score and saves it.
3. If the over or innings ended, predictions are scored.
4. The ball is broadcast to everyone watching.
5. If AI is configured, commentary for wickets and 4+ runs is requested and sent later.

## Data model
| Table | Columns | Rule |
|---|---|---|
| users | id, email, name, password, role | email is unique; password is salted scrypt |
| balls | match_id, seq, game, data (JSON) | primary key (match_id, seq) |
| predictions | id, user_id, match_id, game, innings, over_no, bucket, points | one per user per over; points NULL until scored |
| chat | id, match_id, name, text | last 50 returned |

`seq` only rises, even when a new game starts, so a client can ask for everything after the last ball it saw.
The score is calculated from the balls.

## Trade-offs
| Choice | Gain | Cost |
|---|---|---|
| SQLite | no database server to run | one instance; needs a persistent disk |
| In-process WebSocket broadcast | simple and fast | cannot scale across servers without pub/sub |
| Ball stored as JSON | easy to replay as sent | hard to query by player in SQL |
| Score recalculated from balls | one source of truth | repeated work on each ball |
| Template commentary first, AI later | a slow AI never delays the score | commentary may change after it appears |
| Rule-based Q&A | answers come only from match data | understands few phrasings |
| Own HMAC tokens | only one dependency | no revocation before 24 h expiry; a library is safer in production |
| Token in localStorage | simple | exposed if a script injection ever occurs; user text is inserted with textContent |
| In-memory rate limits | no extra service | reset on restart |
