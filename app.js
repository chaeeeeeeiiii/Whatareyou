"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ?test 를 붙이면 탭마다 다른 플레이어가 됩니다 (혼자 5탭 테스트용)
const TEST = new URLSearchParams(location.search).has("test");
const store = TEST ? sessionStorage : localStorage;
const configured = window.SUPABASE_URL && !window.SUPABASE_URL.includes("YOUR-PROJECT");
const db = configured ? supabase.createClient(window.SUPABASE_URL, window.SUPABASE_KEY, { auth: { storage: store } }) : null;

let code = store.getItem("wg_room");
let state = null, channel = null, deadline = 0, loading = false;
let picked = [], draft = "", turnKey = "", sentDraft = "", submitting = false;
let panelKey = "", logKey = "";

function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2500);
}

async function ensureAuth() {
  if (!db) throw new Error("config.js에 Supabase 주소와 키를 넣어 주세요.");
  const { data } = await db.auth.getSession();
  if (data.session) return;
  const { error } = await db.auth.signInAnonymously();
  if (error) throw new Error("익명 로그인 실패: " + error.message);
}

async function rpc(fn, args) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

// 버튼 동작: 실행 → 다른 사람에게 알림 → 새로고침
async function act(fn, args) {
  try {
    await rpc(fn, args);
    channel?.send({ type: "broadcast", event: "changed", payload: {} });
    await refresh();
    return true;
  } catch (e) { toast(e.message); return false; }
}

function enter(c) {
  code = c;
  store.setItem("wg_room", c);
  if (channel) db.removeChannel(channel);
  channel = db.channel("wg-" + c).on("broadcast", { event: "changed" }, () => refresh()).subscribe();
  refresh();
}

function goHome() {
  if (channel) db.removeChannel(channel);
  channel = null; code = null; state = null; panelKey = logKey = turnKey = "";
  store.removeItem("wg_room");
  show("home");
}

function show(id) {
  for (const s of ["home", "lobby", "game"]) $(s).hidden = s !== id;
  if (id !== "game") $("panel").hidden = true;
}

async function refresh() {
  if (!code || loading) return;
  loading = true;
  const asked = code;
  try {
    const s = await rpc("wg_state", { p_code: asked });
    if (code !== asked) return;
    const phaseChanged = state && (state.phase !== s.phase || state.turn !== s.turn || state.round !== s.round);
    state = s;
    deadline = s.remaining == null ? 0 : performance.now() + s.remaining * 1000;
    render();
    if (phaseChanged) channel?.send({ type: "broadcast", event: "changed", payload: {} });
  } catch (e) {
    if (/없는 방|참가자가 아니/.test(e.message)) goHome();
    toast(e.message);
  } finally { loading = false; }
}

const nameOf = (uid) => state.players.find((p) => p.uid === uid)?.name ?? "?";
const speaker = () => state.order[state.turn];

function render() {
  if (state.phase === "lobby") return renderLobby();
  show("game");
  renderLog();
  renderPanel();
}

function renderLobby() {
  show("lobby");
  logKey = panelKey = turnKey = "";
  const isHost = state.host === state.me, n = state.players.length;
  $("roomcode").textContent = state.code;
  $("members").innerHTML = state.players.map((p) =>
    `<li>${esc(p.name)}${p.uid === state.host ? " 👑" : ""}${p.uid === state.me ? " (나)" : ""}</li>`).join("")
    + '<li class="empty">기다리는 중…</li>'.repeat(5 - n);
  $("start").disabled = !isHost || n !== 5;
  $("start").textContent = isHost ? `게임 시작 (${n}/5)` : `방장이 시작하길 기다리는 중 (${n}/5)`;
}

function renderLog() {
  const key = JSON.stringify([state.phase, state.turns.map((t) => [t.id, t.closed])]);
  if (key === logKey) return;
  logKey = key;
  $("situation").textContent = state.situation;
  $("order").textContent = "순서: " + state.order.map(nameOf).join(" → ");
  $("date").textContent = new Date().toLocaleDateString("ko-KR");

  let html = "", round = 0;
  for (const t of state.turns) {
    if (t.round !== round) { round = t.round; html += `<div class="round">ROUND 0${round}</div>`; }
    const okNames = t.votes.filter((v) => v.ok).map((v) => esc(nameOf(v.voter)));
    html += `<div class="msg ${t.speaker === state.me ? "mine" : ""}"><div class="who">${esc(nameOf(t.speaker))}</div>
      <div class="bubble ${t.body ? "" : "blank"}">${t.body ? esc(t.body) : "(말을 잇지 못했다 · 실패 1점)"}</div>
      <div class="meta">${t.cards.map(esc).join(" • ")}</div>
      ${okNames.length ? `<div class="meta">${okNames.join(", ")} · 납득</div>` : ""}</div>`;
    for (const v of t.votes.filter((v) => !v.ok)) {
      html += `<div class="msg ${v.voter === state.me ? "mine" : ""}"><div class="who">${esc(nameOf(v.voter))}</div>
        <div class="bubble no">너 지금 무슨말을 하는거야?</div></div>`;
    }
  }
  $("log").innerHTML = html;

  const over = state.phase === "over";
  $("result").hidden = $("endbtns").hidden = !over;
  if (over) {
    const rows = state.order.map((uid) => ({
      name: nameOf(uid),
      fail: state.turns.reduce((n, t) => n + (t.speaker === uid ? (t.body ? t.votes.filter((v) => !v.ok).length : 1) : 0), 0),
      ok: state.turns.reduce((n, t) => n + (t.speaker === uid ? t.votes.filter((v) => v.ok).length : 0), 0),
    })).sort((a, b) => a.fail - b.fail);
    const max = Math.max(...rows.map((r) => r.fail));
    $("result").innerHTML = "<h3>GAME OVER</h3>" + rows.map((r) => {
      const lose = max > 0 && r.fail === max;
      return `<div class="${lose ? "lose" : ""}"><span>${esc(r.name)} · ${lose ? "패배" : "승리"}</span><span>실패 ${r.fail} · 납득 ${r.ok}</span></div>`;
    }).join("");
    $("restart").hidden = state.host !== state.me;
  }
  requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }));
}

function renderPanel() {
  const { phase, round, turn, hand, me } = state;
  $("panel").hidden = phase === "over";
  if (phase === "over") return;

  const mine = speaker() === me;
  const cur = state.turns.find((t) => t.round === round && t.turn === turn);
  const newTurn = `${round}-${turn}`;
  if (phase === "speaking" && turnKey !== newTurn) {
    turnKey = newTurn; picked = []; draft = ""; sentDraft = ""; submitting = false;
    if (mine) navigator.vibrate?.(200);
  }
  picked = picked.filter((c) => hand.includes(c));

  $("phase").textContent = {
    speaking: `R${round} · ${mine ? `내 차례! 카드 ${round}장` : `${nameOf(speaker())} 님 발언 중`}`,
    judging: `R${round} · 판정 중 (${cur?.vote_count ?? 0}/4)`,
    discard: `R${round} 종료 · 버릴 카드 1장 선택`,
  }[phase];

  // 입력 중인 글이 지워지지 않도록, 상황이 바뀔 때만 다시 그림
  const key = [phase, round, turn, hand.join(), state.discard, cur?.voted,
    state.players.filter((p) => p.discarded).length].join("|");
  if (key === panelKey) return;
  panelKey = key;

  const canPick = (phase === "speaking" && mine) || phase === "discard";
  $("hand").innerHTML = hand.map((c) => {
    const on = phase === "discard" ? state.discard === c : picked.includes(c);
    return `<button class="card ${on ? "on" : ""}" data-card="${esc(c)}" ${canPick ? "" : "disabled"}>${esc(c)}</button>`;
  }).join("");

  let a = "";
  if (phase === "speaking" && mine) {
    a = `<textarea id="text" maxlength="600" placeholder="고른 카드를 대사에 녹여 보세요">${esc(draft)}</textarea>
         <button id="send" class="primary">보내기</button>`;
  } else if (phase === "judging" && !mine && !cur?.voted) {
    a = `<div class="judge"><button class="yes" data-ok="1">납득했어.</button><button class="nope" data-ok="0">너 지금 무슨말을 하는거야?</button></div>`;
  } else if (phase === "judging") {
    a = `<p class="muted">${mine ? "모두의 판정을 기다리는 중…" : "판정 완료! 다른 사람을 기다리는 중…"}</p>`;
  } else if (phase === "discard") {
    const done = state.players.filter((p) => p.discarded).length;
    a = `<p class="muted">버린 자리는 새 카드로 채워져요. (${done}/5 선택)</p>`;
  }
  $("action").innerHTML = a;
}

async function submit() {
  if (submitting) return;
  submitting = true;
  const ok = await act("wg_submit", { p_code: code, p_round: state.round, p_turn: state.turn, p_body: draft, p_cards: picked });
  if (!ok) submitting = false;
}

$("hand").addEventListener("click", (e) => {
  const b = e.target.closest("[data-card]");
  if (!b || b.disabled) return;
  const c = b.dataset.card;
  if (state.phase === "discard") return act("wg_discard", { p_code: code, p_round: state.round, p_card: c });
  if (picked.includes(c)) picked = picked.filter((x) => x !== c);
  else if (picked.length < state.round) picked.push(c);
  else if (state.round === 1) picked = [c];
  else return toast(`이번 라운드는 ${state.round}장까지예요.`);
  for (const el of $("hand").children) el.classList.toggle("on", picked.includes(el.dataset.card));
});

$("action").addEventListener("input", (e) => { if (e.target.id === "text") draft = e.target.value; });
$("action").addEventListener("click", (e) => {
  if (e.target.id === "send") submit();
  const ok = e.target.dataset.ok;
  if (ok !== undefined) {
    const cur = state.turns[state.turns.length - 1];
    act("wg_vote", { p_code: code, p_turn_id: cur.id, p_ok: ok === "1" });
  }
});

// 타이머, 시간 초과 자동 전송
setInterval(() => {
  if (!state || !deadline || state.phase === "over" || state.phase === "lobby") return ($("timer").textContent = "");
  const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  $("timer").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  $("timer").classList.toggle("urgent", left <= 10);
  if (left === 0 && state.phase === "speaking" && speaker() === state.me) submit();
}, 250);

// 작성 중인 대사 임시 저장 (앱이 꺼져도 시간이 되면 전송)
setInterval(async () => {
  if (!state || state.phase !== "speaking" || speaker() !== state.me || submitting) return;
  const key = JSON.stringify([turnKey, draft, picked]);
  if (key === sentDraft) return;
  try { await rpc("wg_draft", { p_code: code, p_body: draft, p_cards: picked }); sentDraft = key; } catch { /* 다음에 재시도 */ }
}, 1000);

setInterval(refresh, 2000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

async function createOrJoin(join) {
  const name = $("name").value.trim();
  if (!name) return toast("닉네임을 입력해 주세요.");
  if (join && !$("code").value.trim()) return toast("방 코드를 입력해 주세요.");
  try {
    await ensureAuth();
    store.setItem("wg_name", name);
    const c = join ? await rpc("wg_join", { p_code: $("code").value, p_name: name }) : await rpc("wg_create", { p_name: name });
    enter(c);
    channel.send({ type: "broadcast", event: "changed", payload: {} });
  } catch (e) { toast(e.message); }
}

$("create").onclick = () => createOrJoin(false);
$("join").onclick = () => createOrJoin(true);
$("start").onclick = () => act("wg_start", { p_code: code });
$("restart").onclick = () => act("wg_restart", { p_code: code });
$("leave").onclick = async () => { await act("wg_leave", { p_code: code }); goHome(); };
$("exit").onclick = goHome;
$("share").onclick = async () => {
  const url = `${location.origin}${location.pathname}?${TEST ? "test&" : ""}room=${code}`;
  try { await navigator.clipboard.writeText(url); toast("초대 링크를 복사했어요."); } catch { prompt("이 링크를 보내 주세요", url); }
};
$("save").onclick = async () => {
  try {
    const canvas = await html2canvas($("record"), { scale: 2, backgroundColor: "#f5f9fd" });
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = "record.png";
    a.click();
  } catch { toast("저장에 실패했어요. 화면 캡처를 이용해 주세요."); }
};

// 시작
(async () => {
  $("name").value = store.getItem("wg_name") || "";
  const invited = new URLSearchParams(location.search).get("room");
  if (invited) $("code").value = invited.toUpperCase();
  if (!db) return toast("config.js에 Supabase 주소와 키를 넣어 주세요.");
  if (code && (!invited || invited.toUpperCase() === code)) {
    try { await ensureAuth(); enter(code); } catch (e) { toast(e.message); }
  }
})();
