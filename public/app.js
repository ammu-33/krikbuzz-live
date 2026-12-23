// Browser code. All user text is added with textContent, never innerHTML (prevents XSS).
const $ = (sel) => document.querySelector(sel);
const matchId = 'demo';
let lastSeq = 0;       // newest ball we have shown; sent to the server when reconnecting
let open = null;       // the over we can predict
let retryMs = 500;
let token = localStorage.getItem('token');

function showError(message) {
  const box = $('#error');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(showError.timer);
  showError.timer = setTimeout(() => { box.hidden = true; }, 4000);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status === 401 && token) setUser(null); // expired login
  if (!res.ok) throw new Error(data.error);
  return data;
}

// Run an action and show any error to the user.
const safely = (fn) => async (...args) => {
  try { await fn(...args); } catch (e) { showError(e.message || 'Network problem. Try again.'); }
};

function addItem(list, text, id, newestFirst) {
  const li = document.createElement('li');
  li.textContent = text;
  if (id) li.id = id;
  list[newestFirst ? 'prepend' : 'append'](li);
  list.parentElement.querySelector('.empty').hidden = true;
  while (list.children.length > 60) list[newestFirst ? 'lastChild' : 'firstChild'].remove();
}

function showScore(s, innings) {
  $('#score').textContent = `${s.runs}/${s.wickets} (${s.overs})`;
  $('#meta').textContent = `Innings ${innings} · Run rate ${s.runRate}${s.target ? ` · Target ${s.target}` : ''}`;
}

function showBall(b) {
  if (b.seq <= lastSeq) return; // already shown
  lastSeq = b.seq;
  showScore(b.score, b.innings);
  if (b.innings === 1 && b.over === 1) $('#summary').hidden = true;
  addItem($('#balls'), `${b.over - 1}.${b.ball}  ${b.commentary}`, `ball-${b.seq}`, true);
}

function showSummary(s) {
  if (!s) return;
  const box = $('#summary');
  box.replaceChildren(...[s.summary, ...s.highlights].map((t) => Object.assign(document.createElement('p'), { textContent: t })));
  box.hidden = false;
}

function showLeaders(rows) {
  $('#leaders').replaceChildren();
  for (const r of rows) addItem($('#leaders'), `${r.name}: ${r.points} pts`);
}

function showChat(m) {
  if (!document.getElementById(`chat-${m.id}`)) addItem($('#messages'), `${m.name}: ${m.text}`, `chat-${m.id}`);
}

async function refresh() {
  const { matches } = await api('/api/matches');
  const m = matches.find((x) => x.id === matchId);
  $('#teams').textContent = `${m.teams[0]} vs ${m.teams[1]}`;
  if (m.score) showScore(m.score, m.score.innings);
  open = m.openOver;
  $('#openOver').textContent = open ? `Runs in innings ${open.innings}, over ${open.over}?` : 'Predictions closed';
  showSummary(m.summary);
  return m;
}

function connect() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${scheme}://${location.host}/ws?matchId=${matchId}&since=${lastSeq}`);
  ws.onopen = safely(async () => {
    $('#status').textContent = '● Live';
    retryMs = 500;
    const m = await refresh();
    if (m.lastSeq + 5 < lastSeq) { lastSeq = 0; $('#balls').replaceChildren(); ws.close(); } // server was reset
  });
  ws.onmessage = safely(async (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'ball') { showBall(msg); if (msg.overEnd || msg.ball === 1) await refresh(); }
    if (msg.type === 'commentary') {
      const li = document.getElementById(`ball-${msg.ballSeq}`);
      if (li) li.textContent = `${li.textContent.split('  ')[0]}  ${msg.text}`;
    }
    if (msg.type === 'chat') showChat(msg);
    if (msg.type === 'leaderboard') showLeaders(msg.leaderboard);
    if (msg.type === 'summary') showSummary(msg);
  });
  ws.onclose = () => {
    $('#status').textContent = 'Reconnecting…';
    setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, 8000); // exponential backoff
  };
}

function setUser(session) {
  token = session?.token ?? null;
  if (session) {
    localStorage.setItem('token', session.token);
    localStorage.setItem('name', session.user.name);
  } else localStorage.removeItem('token');
  $('#auth').hidden = Boolean(token);
  $('#who').hidden = !token;
  $('#who span').textContent = `Hi, ${localStorage.getItem('name')}`;
}

$('#auth').addEventListener('submit', safely(async (e) => {
  e.preventDefault();
  const form = Object.fromEntries(new FormData(e.target));
  setUser(await api(`/api/auth/${e.submitter?.value ?? 'login'}`, form));
}));
$('#logout').onclick = () => setUser(null);

document.querySelectorAll('nav button').forEach((button) => {
  button.onclick = () => {
    document.querySelectorAll('nav button').forEach((b) => {
      b.setAttribute('aria-pressed', b === button);
      document.getElementById(b.dataset.tab).hidden = b !== button;
    });
  };
});

$('#buckets').addEventListener('click', safely(async (e) => {
  if (e.target.tagName !== 'BUTTON' || !open) return;
  const { over, bucket } = await api(`/api/matches/${matchId}/predictions`,
    { innings: open.innings, over: open.over, bucket: e.target.textContent });
  $('#predictMsg').textContent = `Saved: ${bucket} runs in over ${over}.`;
}));

$('#chatForm').addEventListener('submit', safely(async (e) => {
  e.preventDefault();
  showChat(await api(`/api/matches/${matchId}/chat`, { text: e.target.text.value }));
  e.target.reset();
}));

$('#askForm').addEventListener('submit', safely(async (e) => {
  e.preventDefault();
  $('#answer').textContent = 'Thinking…';
  try {
    $('#answer').textContent = (await api(`/api/matches/${matchId}/ask`, { question: e.target.question.value })).answer;
  } catch (err) { $('#answer').textContent = ''; throw err; }
}));

setUser(token ? { token, user: { name: localStorage.getItem('name') } } : null);
safely(async () => {
  const m = await refresh();
  lastSeq = Math.max(0, m.lastSeq - 12); // first visit: replay just the last 12 balls
  showLeaders((await api(`/api/matches/${matchId}/leaderboard`)).leaderboard);
  (await api(`/api/matches/${matchId}/chat`)).messages.forEach(showChat);
})().finally(connect);
