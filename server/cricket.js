// Scoring rules. Pure functions: no database, no network.
export const bucketFor = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
export const BUCKETS = ['0-5', '6-10', '11+'];
export const points = (predicted, actual) => (predicted === actual ? 10 : 0);

export function scorecard(balls) {
  let runs = 0, wickets = 0, legal = 0;
  const batters = {}, bowlers = {};
  for (const b of balls) {
    runs += b.runs + b.extraRuns;
    if (b.extra !== 'wide') legal++;
    batters[b.batter] = (batters[b.batter] ?? 0) + b.runs;
    bowlers[b.bowler] = (bowlers[b.bowler] ?? 0) + (b.wicket ? 1 : 0);
    if (b.wicket) wickets++;
  }
  return {
    runs, wickets, legal, batters, bowlers,
    overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    runRate: legal ? ((runs * 6) / legal).toFixed(2) : '0.00',
  };
}
