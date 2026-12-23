// Ball simulator, saving balls, and settling predictions.
import { scorecard, bucketFor, points } from './cricket.js';
import { templateCommentary, inningsSummary } from './ai.js';

export const TEAMS = ['Mumbai Mariners', 'Chennai Comets'];
const SQUADS = [
  ['Arun', 'Bala', 'Chirag', 'Dev', 'Eshan', 'Farid', 'Gopal', 'Harsh', 'Irfan', 'Jatin', 'Kiran'],
  ['Lokesh', 'Manav', 'Nitin', 'Om', 'Pranav', 'Qadir', 'Rahul', 'Sameer', 'Tarun', 'Uday', 'Varun'],
];

function randomOutcome() {
  const r = Math.random() * 100;
  if (r < 4) return { runs: 0, extra: 'wide', extraRuns: 1, wicket: false };
  if (r < 9) return { runs: 0, extra: null, extraRuns: 0, wicket: true };
  const runs = r < 42 ? 0 : r < 76 ? 1 : r < 84 ? 2 : r < 85 ? 3 : r < 95 ? 4 : 6;
  return { runs, extra: null, extraRuns: 0, wicket: false };
}

// Work out who faces next by replaying the innings.
function batters(balls, squad) {
  let striker = 0, other = 1, next = 2;
  for (const b of balls) {
    if (b.wicket) striker = next++;
    else if (b.runs % 2) [striker, other] = [other, striker];
    if (b.overEnd) [striker, other] = [other, striker];
  }
  return squad[striker];
}

export function createEngine(db) {
  const parse = (row) => row && JSON.parse(row.data);
  const last = (matchId) => parse(db.prepare(
    'SELECT data FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1').get(matchId));
  const gameBalls = (matchId, game) => db.prepare(
    'SELECT data FROM balls WHERE match_id = ? AND game = ? ORDER BY seq').all(matchId, game).map(parse);
  const since = (matchId, seq) => db.prepare(
    'SELECT data FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq LIMIT 500').all(matchId, seq).map(parse);
  const save = (matchId, b) => db.prepare(
    'INSERT OR REPLACE INTO balls (match_id, seq, game, data) VALUES (?, ?, ?, ?)')
    .run(matchId, b.seq, b.game, JSON.stringify(b));

  // Scorecard of the innings now being shown.
  function card(matchId) {
    const b = last(matchId);
    if (!b) return null;
    const balls = gameBalls(matchId, b.game).filter((x) => x.innings === b.innings);
    return { ...scorecard(balls), innings: b.innings, target: b.score.target };
  }

  // The next over that has not started yet.
  function openOver(matchId) {
    const b = last(matchId);
    if (!b) return { game: 1, innings: 1, over: 1 };
    if (b.inningsEnd) {
      return b.innings === 1 ? { game: b.game, innings: 2, over: 1 } : { game: b.game + 1, innings: 1, over: 1 };
    }
    return b.over < 20 ? { game: b.game, innings: b.innings, over: b.over + 1 } : null;
  }

  function settle(matchId, ball, balls) {
    const actual = bucketFor(balls.filter((b) => b.over === ball.over)
      .reduce((sum, b) => sum + b.runs + b.extraRuns, 0));
    const rows = db.prepare(`SELECT id, bucket FROM predictions
      WHERE match_id = ? AND game = ? AND innings = ? AND over_no = ? AND points IS NULL`)
      .all(matchId, ball.game, ball.innings, ball.over);
    const update = db.prepare('UPDATE predictions SET points = ? WHERE id = ?');
    for (const r of rows) update.run(points(r.bucket, actual), r.id);
    return rows.length > 0;
  }

  function tick(matchId) {
    const prev = last(matchId);
    let game = prev?.game ?? 1, innings = prev?.innings ?? 1;
    if (prev?.inningsEnd) {
      if (innings === 1) innings = 2;
      else { game++; innings = 1; }
    }
    const all = gameBalls(matchId, game);
    const balls = all.filter((b) => b.innings === innings);
    const before = scorecard(balls);
    const target = innings === 2 ? scorecard(all.filter((b) => b.innings === 1)).runs + 1 : null;
    const over = Math.floor(before.legal / 6) + 1;
    const ball = {
      type: 'ball', seq: (prev?.seq ?? 0) + 1, game, innings, over,
      ball: (before.legal % 6) + 1,
      batter: batters(balls, SQUADS[innings - 1]),
      bowler: SQUADS[2 - innings][6 + ((over - 1) % 5)],
      ...randomOutcome(),
    };
    balls.push(ball);
    const now = scorecard(balls);
    ball.score = { runs: now.runs, wickets: now.wickets, overs: now.overs, runRate: now.runRate, target };
    ball.overEnd = ball.extra !== 'wide' && now.legal % 6 === 0;
    ball.inningsEnd = now.wickets === 10 || now.legal === 120 || Boolean(target && now.runs >= target);
    ball.commentary = templateCommentary(ball);
    save(matchId, ball);
    const scored = (ball.overEnd || ball.inningsEnd) && settle(matchId, ball, balls);
    const summary = ball.inningsEnd ? inningsSummary(TEAMS[innings - 1], innings, now) : null;
    return { ball, scored, summary };
  }

  return { tick, last, gameBalls, since, save, card, openOver };
}
