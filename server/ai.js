// Commentary, chat moderation, match Q&A and innings summary.
export const REFUSAL = "Sorry, I can't answer that from the match data.";

const BLOCKED = /\b(idiot|stupid|moron|loser|hate you)\b/i;
export const isAbusive = (text) => BLOCKED.test(text);

// Every number in the text must also appear in the data.
export function numbersAreGrounded(text, data) {
  const numbers = (s) => String(s).match(/\d+(\.\d+)?/g) ?? [];
  const known = new Set(numbers(JSON.stringify(data)));
  return numbers(text).every((n) => known.has(n));
}

export function templateCommentary(b) {
  const who = `${b.bowler} to ${b.batter}`;
  if (b.wicket) return `${who}, OUT!`;
  if (b.extra === 'wide') return `${who}, wide ball.`;
  if (b.runs === 6) return `${who}, SIX!`;
  if (b.runs === 4) return `${who}, FOUR!`;
  if (b.runs === 0) return `${who}, no run.`;
  return `${who}, ${b.runs} run${b.runs > 1 ? 's' : ''}.`;
}

// Optional: any OpenAI-compatible provider. Returns null on any problem.
export async function llmCommentary(llm, ball) {
  const facts = { batter: ball.batter, bowler: ball.bowler, runs: ball.runs,
    extra: ball.extra, wicket: ball.wicket, score: ball.score };
  try {
    const res = await fetch(`${llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${llm.apiKey}` },
      body: JSON.stringify({ model: llm.model, messages: [
        { role: 'system', content: 'Write one short line of cricket commentary. Use only the facts given.' },
        { role: 'user', content: JSON.stringify(facts) },
      ] }),
      signal: AbortSignal.timeout(4000),
    });
    const text = (await res.json()).choices[0].message.content.trim().slice(0, 200);
    return text && numbersAreGrounded(text, facts) ? text : null;
  } catch {
    return null;
  }
}

const best = (table) => Object.entries(table).sort((a, b) => b[1] - a[1])[0];

export function answerQuestion(question, card) {
  const q = question.toLowerCase();
  if (!card || /\b(will|would|predict|win|winner)\b/.test(q)) return REFUSAL;
  if (q.includes('top scorer')) {
    const [name, runs] = best(card.batters);
    return `${name} is the top scorer with ${runs} runs in this innings.`;
  }
  if (/top (bowler|wicket)|most wickets/.test(q)) {
    const [name, wickets] = best(card.bowlers);
    return `${name} has the most wickets: ${wickets} in this innings.`;
  }
  const player = Object.keys(card.batters)
    .find((n) => new RegExp(`\\b${n.toLowerCase()}\\b`).test(q)); // whole word: "Om" is not in "from"
  if (player && q.includes('runs')) return `${player} has ${card.batters[player]} runs.`;
  if (/(what('s| is) the score|current score)/.test(q)) {
    return `The score is ${card.runs}/${card.wickets} after ${card.overs} overs.`;
  }
  if (q.includes('run rate')) return `The run rate is ${card.runRate}.`;
  if (q.includes('target')) return card.target ? `The target is ${card.target}.` : REFUSAL;
  return REFUSAL;
}

export function inningsSummary(team, innings, card) {
  const [batter, runs] = best(card.batters);
  const [bowler, wickets] = best(card.bowlers);
  return {
    summary: `Innings ${innings}: ${team} scored ${card.runs}/${card.wickets} in ${card.overs} overs.`,
    highlights: [`Top scorer: ${batter}, ${runs} runs`, `Best bowler: ${bowler}, ${wickets} wickets`],
  };
}
