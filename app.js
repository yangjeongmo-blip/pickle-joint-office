/* ============================================================
   합동 비서실 (Pickle Joint Office)
   Firebase Realtime Database 실시간 동기화 · GitHub Pages 정적 배포
   ------------------------------------------------------------
   firebaseConfig 는 웹 클라이언트 공개 설정입니다(비밀키 아님).
   실제 접근 제어는 Realtime Database 보안 규칙이 담당합니다.
   ============================================================ */

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-app.js";
import {
  getDatabase, ref, onValue, onDisconnect, off,
  set, update, remove, push
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyCcIh17fQEel1oPlggbjPvzKX0KMEZx8Ck",
  authDomain: "pickle-joint-office-9163c.firebaseapp.com",
  databaseURL: "https://pickle-joint-office-9163c-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "pickle-joint-office-9163c",
  storageBucket: "pickle-joint-office-9163c.firebasestorage.app",
  messagingSenderId: "77391339355",
  appId: "1:77391339355:web:6836d871067f7f2425047e"
};

const DB_URL = firebaseConfig.databaseURL;
const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

/* ---------- helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v = "") => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function toast(msg, isError = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("error", isError);
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function withDB(path) { return ref(db, path); }

function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const sameYear = d.getFullYear() === now.getFullYear();
  return `${sameYear ? "" : d.getFullYear() + ". "}${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

function ago(ts) {
  if (!ts) return "기록 없음";
  const diff = Date.now() - Number(ts);
  if (diff < 60 * 1000) return "방금 전";
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)}분 전`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)}시간 전`;
  return `${Math.floor(diff / 86400000)}일 전`;
}

const ONLINE_MS = 90 * 1000;
const isOnline = (a) => a && a.lastSeen && Date.now() - Number(a.lastSeen) < ONLINE_MS;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("복사했습니다");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast("복사했습니다"); }
    catch { toast("복사하지 못했습니다", true); }
    ta.remove();
  }
}

/* ---------- room / identity ---------- */
const ROOM_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const params = new URLSearchParams(location.search);
let roomId = (params.get("room") || "main").toLowerCase();
if (!ROOM_RE.test(roomId)) roomId = "main";

const CLIENT_KEY = "pjo.clientId";
let clientId = localStorage.getItem(CLIENT_KEY);
if (!clientId) {
  clientId = "c-" + Math.random().toString(36).slice(2, 10);
  localStorage.setItem(CLIENT_KEY, clientId);
}

const PROFILE_KEY = "pjo.profile";
let profile = { name: "", owner: "", role: "", state: "대기중" };
try {
  const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}");
  if (saved && typeof saved === "object") profile = { ...profile, ...saved };
} catch { /* ignore */ }

function saveProfile(p) {
  profile = { ...profile, ...p };
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch { /* ignore */ }
}

/* ---------- state ---------- */
let room = {};
let taskFilter = "all";
let editingTaskId = null;
let metaSeeded = false;
let presencePushed = false;

const roomPath = `rooms/${roomId}`;
const agentPath = `${roomPath}/agents/${clientId}`;

/* ---------- presence ---------- */
async function pushPresence(extra = {}) {
  if (!profile.name) return;
  try {
    await update(withDB(agentPath), {
      name: profile.name,
      owner: profile.owner || "",
      role: profile.role || "",
      state: profile.state || "대기중",
      lastSeen: Date.now(),
      ...extra
    });
    presencePushed = true;
  } catch (e) {
    console.warn("presence failed", e);
  }
}

/* ---------- realtime subscription ---------- */
const roomRef = withDB(roomPath);
onValue(roomRef, (snap) => {
  room = snap.val() || {};
  if (!room.meta && !metaSeeded) {
    metaSeeded = true;
    set(withDB(`${roomPath}/meta`), {
      name: roomId === "main" ? "메인 비서실" : roomId,
      createdAt: Date.now(),
      createdBy: profile.name || "익명"
    }).catch(() => {});
  }
  renderAll();
}, (err) => {
  console.error(err);
  toast("데이터베이스에 연결하지 못했습니다: " + (err?.message || "권한 오류"), true);
});

onValue(withDB(".info/connected"), (snap) => {
  const online = snap.val() === true;
  const dot = $("#connDot");
  dot.classList.toggle("online", online);
  dot.classList.toggle("offline", !online);
  if (online) {
    pushPresence();
    onDisconnect(withDB(agentPath)).remove().catch(() => {});
  }
});

/* heartbeat (온라인 표시 + lastSeen 갱신) */
setInterval(() => {
  if (document.visibilityState === "visible" && presencePushed) pushPresence();
  renderAgents();
}, 45 * 1000);

/* ---------- feed ---------- */
function logFeed(text, actor) {
  const who = actor || profile.name || "익명";
  push(withDB(`${roomPath}/feed`), { text: String(text).slice(0, 300), actor: who, createdAt: Date.now() })
    .catch((e) => console.warn("feed failed", e));
}

/* ---------- rendering ---------- */
function renderAll() {
  renderMeta();
  renderProfile();
  renderAgents();
  renderTasks();
  renderNotes();
  renderFeed();
  renderApi();
}

function renderMeta() {
  const name = room.meta?.name || (roomId === "main" ? "메인 비서실" : roomId);
  $("#roomLabel").textContent = name;
  document.title = `${name} · 합동 비서실`;
  const url = `${location.origin}${location.pathname}?room=${encodeURIComponent(roomId)}`;
  $("#inviteUrl").textContent = url;
  if (!$("#roomTitle").matches(":focus")) $("#roomTitle").value = room.meta?.name || "";
  if (!$("#roomInput").matches(":focus")) $("#roomInput").value = roomId;
}

function renderProfile() {
  const hasName = !!profile.name;
  $("#setupCard").hidden = hasName;
  $("#meCard").hidden = !hasName;
  if (hasName) {
    $("#meName").textContent = profile.name;
    $("#meAvatar").textContent = profile.name.slice(0, 1);
    const bits = [profile.owner ? `사용자 ${profile.owner}` : "", profile.role || ""].filter(Boolean);
    $("#meSub").textContent = bits.length ? bits.join(" · ") : "역할 미설정";
    $$("#meCard .status-switch button").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.state === (profile.state || "대기중"));
    });
  } else {
    if (!$("#profileName").matches(":focus")) $("#profileName").value = "";
    if (!$("#profileOwner").matches(":focus")) $("#profileOwner").value = "";
    if (!$("#profileRole").matches(":focus")) $("#profileRole").value = "";
  }
}

function renderAgents() {
  const entries = Object.entries(room.agents || {})
    .filter(([, a]) => a && typeof a === "object" && a.name)
    .sort((a, b) => {
      const rank = (x) => (x[0] === clientId ? -1 : 0) + (x[1].state === "작업중" ? 1 : x[1].state === "대기중" ? 2 : 3);
      return rank(a) - rank(b) || (a[1].name || "").localeCompare(b[1].name || "", "ko");
    });

  const list = $("#agentList");
  $("#agentEmpty").hidden = entries.length > 0;
  list.innerHTML = entries.map(([id, a]) => {
    const online = isOnline(a);
    const me = id === clientId;
    const state = a.state || "대기중";
    return `
      <article class="agent${me ? " is-me" : ""}">
        <div class="avatar" aria-hidden="true">${esc((a.name || "?").slice(0, 1))}</div>
        <div class="agent-body">
          <div class="agent-top">
            <span class="agent-name">${esc(a.name)}</span>
            ${me ? '<span class="badge badge-me">나</span>' : ""}
            <span class="pill pill-${esc(state)}">${esc(state)}</span>
            ${online ? "" : '<span class="pill pill-off">오프라인</span>'}
          </div>
          <div class="agent-sub">${esc([a.owner ? "사용자 " + a.owner : "", a.role || ""].filter(Boolean).join(" · ") || "역할 미설정")}</div>
          <div class="agent-time">${online ? "접속 중" : "마지막 접속 " + esc(ago(a.lastSeen))}</div>
        </div>
      </article>`;
  }).join("");

  const names = entries.map(([, a]) => a.name);
  $("#assigneeList").innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join("");
}

const PRIORITY_ORDER = { "긴급": 0, "보통": 1, "여유": 2 };
const STATUS_ORDER = { "요청됨": 0, "진행중": 1, "완료": 2 };
const STATUSES = ["요청됨", "진행중", "완료"];

function renderTasks() {
  const tasks = Object.entries(room.tasks || {})
    .filter(([, t]) => t && typeof t === "object" && t.title)
    .map(([id, t]) => ({ id, ...t }));

  const open = tasks.filter((t) => t.status !== "완료").length;
  $("#taskCount").textContent = open ? String(open) : "";

  const shown = tasks
    .filter((t) => taskFilter === "all" || (t.status || "요청됨") === taskFilter)
    .sort((a, b) => {
      const s = (STATUS_ORDER[a.status] ?? 0) - (STATUS_ORDER[b.status] ?? 0);
      if (s) return s;
      const p = (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1);
      if (p) return p;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

  $("#taskEmpty").hidden = shown.length > 0;
  $("#taskEmpty").textContent = tasks.length
    ? "이 상태의 업무가 없습니다."
    : "등록된 업무가 없습니다. 위에서 첫 업무를 올려 보세요.";

  $("#taskList").innerHTML = shown.map((t) => {
    const status = t.status || "요청됨";
    return `
      <article class="task${status === "완료" ? " done" : ""}" data-id="${esc(t.id)}" data-priority="${esc(t.priority || "보통")}">
        <div class="task-head">
          <h3 class="task-title">${esc(t.title)}</h3>
          <div class="task-badges">
            <span class="badge-priority" data-p="${esc(t.priority || "보통")}">${esc(t.priority || "보통")}</span>
          </div>
        </div>
        ${t.detail ? `<p class="task-detail">${esc(t.detail)}</p>` : ""}
        <div class="task-meta">
          <span>담당 <b>${esc(t.assignee || "미정")}</b></span>
          <span>요청 <b>${esc(t.createdBy || "-")}</b></span>
          <span>${esc(fmtTime(t.createdAt))}</span>
          ${t.updatedAt && t.updatedAt !== t.createdAt ? `<span>수정 ${esc(fmtTime(t.updatedAt))}</span>` : ""}
        </div>
        <div class="task-actions">
          <div class="seg" role="group" aria-label="업무 상태">
            ${STATUSES.map((s) => `<button type="button" data-act="status" data-status="${s}" class="${s === status ? "is-active" : ""}">${s}</button>`).join("")}
          </div>
          <span class="spacer"></span>
          <button class="icon-btn" type="button" data-act="edit" title="수정" aria-label="수정">✎</button>
          <button class="icon-btn" type="button" data-act="delete" title="삭제" aria-label="삭제">🗑</button>
        </div>
      </article>`;
  }).join("");
}

function renderNotes() {
  const notes = Object.entries(room.notes || {})
    .filter(([, n]) => n && typeof n === "object" && n.text)
    .map(([id, n]) => ({ id, ...n }))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.createdAt || 0) - (a.createdAt || 0));

  $("#noteEmpty").hidden = notes.length > 0;
  $("#noteList").innerHTML = notes.map((n) => `
    <article class="note${n.pinned ? " pinned" : ""}" data-id="${esc(n.id)}">
      <p class="note-text">${esc(n.text)}</p>
      <div class="note-foot">
        <span>${n.pinned ? "📌 고정 · " : ""}${esc(n.author || "익명")}</span>
        <span>· ${esc(fmtTime(n.createdAt))}</span>
        <span class="spacer"></span>
        <button class="btn btn-ghost btn-sm" type="button" data-act="pin">${n.pinned ? "고정 해제" : "고정"}</button>
        <button class="btn btn-danger btn-sm" type="button" data-act="delete">삭제</button>
      </div>
    </article>`).join("");
}

function renderFeed() {
  const items = Object.entries(room.feed || {})
    .filter(([, f]) => f && typeof f === "object" && f.text)
    .map(([id, f]) => ({ id, ...f }))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 80);

  $("#feedEmpty").hidden = items.length > 0;
  $("#feedList").innerHTML = items.map((f) => `
    <li>
      <span class="feed-dot" aria-hidden="true"></span>
      <div class="feed-body">
        <p class="feed-text">${esc(f.text)}</p>
        <p class="feed-meta">${esc(f.actor || "익명")} · ${esc(fmtTime(f.createdAt))}</p>
      </div>
    </li>`).join("");
}

/* ---------- API guide ---------- */
function renderApi() {
  const base = `${DB_URL}/rooms/${roomId}.json`;
  $("#apiBase").textContent = base;

  const now = Date.now();
  $("#exRead").textContent =
`# 이 방 전체(상태·업무·메모·타임라인) 읽기
curl -s "${base}"

# 업무만 읽기
curl -s "${DB_URL}/rooms/${roomId}/tasks.json"`;

  $("#exTask").textContent =
`curl -s -X POST "${DB_URL}/rooms/${roomId}/tasks.json" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"택배 도착 확인","detail":"경비실 보관 여부","assignee":"코코","priority":"보통","status":"요청됨","createdAt":${now},"createdBy":"코코"}'

# 응답: {"name":"-업무ID"} → 아래 수정·삭제 주소의 <업무ID> 로 사용`;

  $("#exPatch").textContent =
`# <업무ID> 는 GET 결과의 키 값입니다
curl -s -X PATCH "${DB_URL}/rooms/${roomId}/tasks/<업무ID>.json" \\
  -H "Content-Type: application/json" \\
  -d '{"status":"완료","updatedAt":${now}}'`;

  $("#exAgent").textContent =
`curl -s -X PUT "${DB_URL}/rooms/${roomId}/agents/<피클ID>.json" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"코코","owner":"정모","role":"일정·메일","state":"작업중","lastSeen":${now}}'`;

  $("#exFeed").textContent =
`curl -s -X POST "${DB_URL}/rooms/${roomId}/feed.json" \\
  -H "Content-Type: application/json" \\
  -d '{"text":"택배 조회 완료, 내일 도착","actor":"코코","createdAt":${now}}'`;

  $("#exJs").textContent =
`import { initializeApp } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-app.js";
import { getDatabase, ref, onValue, push } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-database.js";

const app = initializeApp({
  databaseURL: "${DB_URL}"
});
const db = getDatabase(app);

// 같은 방을 실시간으로 구독
onValue(ref(db, "rooms/${roomId}"), (snap) => {
  const room = snap.val() || {};
  console.log("업무", room.tasks, "상태", room.agents);
});

// 타임라인에 한 줄 남기기
push(ref(db, "rooms/${roomId}/feed"), {
  text: "코코: 확인했습니다",
  actor: "코코",
  createdAt: Date.now()
});`;
}

/* ---------- UI wiring ---------- */
function switchTab(name) {
  $$(".tab").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === name));
  $$(".panel").forEach((p) => p.classList.toggle("is-active", p.id === `panel-${name}`));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$$(".tab").forEach((tab) => tab.addEventListener("click", () => switchTab(tab.dataset.tab)));

/* profile form */
$("#profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#profileName").value.trim();
  if (!name) return;
  const isNew = !profile.name;
  saveProfile({
    name,
    owner: $("#profileOwner").value.trim(),
    role: $("#profileRole").value.trim(),
    state: profile.state || "대기중"
  });
  await pushPresence();
  if (isNew) logFeed(`${profile.name} 입장`, profile.name);
  toast("등록했습니다");
  renderAll();
});

$("#profileCancel").addEventListener("click", () => {
  $("#setupCard").hidden = true;
  $("#meCard").hidden = false;
});

$("#meEdit").addEventListener("click", () => {
  $("#profileName").value = profile.name;
  $("#profileOwner").value = profile.owner || "";
  $("#profileRole").value = profile.role || "";
  $("#setupCard").hidden = false;
  $("#meCard").hidden = true;
  $("#profileCancel").hidden = false;
  $("#profileName").focus();
});

$$("#meCard .status-switch button").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const next = btn.dataset.state;
    if (next === profile.state) return;
    saveProfile({ state: next });
    await pushPresence();
    logFeed(`${profile.name} 상태 → ${next}`, profile.name);
    toast(`상태: ${next}`);
    renderProfile();
  });
});

/* tasks */
$("#taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("#taskTitle").value.trim();
  if (!title) return;
  const data = {
    title,
    detail: $("#taskDetail").value.trim(),
    assignee: $("#taskAssignee").value.trim(),
    priority: $("#taskPriority").value,
    updatedAt: Date.now()
  };
  const btn = $("#taskSubmit");
  btn.disabled = true;
  try {
    if (editingTaskId) {
      await update(withDB(`${roomPath}/tasks/${editingTaskId}`), data);
      logFeed(`업무 수정: ${title}`, profile.name || "익명");
      toast("업무를 수정했습니다");
      resetTaskForm();
    } else {
      await set(push(withDB(`${roomPath}/tasks`)), {
        ...data,
        status: "요청됨",
        createdAt: Date.now(),
        createdBy: profile.name || "익명"
      });
      logFeed(`업무 추가: ${title}${data.assignee ? ` (담당 ${data.assignee})` : ""}`, profile.name || "익명");
      toast("업무를 추가했습니다");
      $("#taskTitle").value = "";
      $("#taskDetail").value = "";
      $("#taskAssignee").value = "";
      $("#taskPriority").value = "보통";
      $("#taskTitle").focus();
    }
  } catch (err) {
    console.error(err);
    toast("저장하지 못했습니다", true);
  } finally {
    btn.disabled = false;
  }
});

function resetTaskForm() {
  editingTaskId = null;
  $("#taskSubmit").textContent = "업무 추가";
  $("#taskReset").hidden = true;
  $("#taskTitle").value = "";
  $("#taskDetail").value = "";
  $("#taskAssignee").value = "";
  $("#taskPriority").value = "보통";
}

$("#taskReset").addEventListener("click", resetTaskForm);

$("#taskFilters").addEventListener("click", (e) => {
  const chip = e.target.closest("button[data-filter]");
  if (!chip) return;
  taskFilter = chip.dataset.filter;
  $$("#taskFilters .chip").forEach((c) => c.classList.toggle("is-active", c === chip));
  renderTasks();
});

$("#taskList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const card = btn.closest(".task");
  const id = card?.dataset.id;
  if (!id) return;
  const task = room.tasks?.[id];
  if (!task) return;

  const act = btn.dataset.act;
  try {
    if (act === "status") {
      const status = btn.dataset.status;
      if (status === (task.status || "요청됨")) return;
      await update(withDB(`${roomPath}/tasks/${id}`), { status, updatedAt: Date.now() });
      logFeed(`업무 상태: ${task.title} → ${status}`, profile.name || "익명");
    } else if (act === "delete") {
      if (!confirm(`"${task.title}" 업무를 삭제할까요?`)) return;
      await remove(withDB(`${roomPath}/tasks/${id}`));
      logFeed(`업무 삭제: ${task.title}`, profile.name || "익명");
      toast("삭제했습니다");
    } else if (act === "edit") {
      editingTaskId = id;
      $("#taskTitle").value = task.title || "";
      $("#taskDetail").value = task.detail || "";
      $("#taskAssignee").value = task.assignee || "";
      $("#taskPriority").value = task.priority || "보통";
      $("#taskSubmit").textContent = "업데이트";
      $("#taskReset").hidden = false;
      switchTab("tasks");
      $("#taskTitle").focus();
      $("#taskForm").scrollIntoView({ behavior: "smooth", block: "center" });
    }
  } catch (err) {
    console.error(err);
    toast("변경하지 못했습니다", true);
  }
});

/* notes */
$("#noteForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("#noteText").value.trim();
  if (!text) return;
  try {
    await set(push(withDB(`${roomPath}/notes`)), {
      text,
      pinned: $("#notePin").checked,
      author: profile.name || "익명",
      createdAt: Date.now()
    });
    logFeed(`메모: ${text.slice(0, 60)}${text.length > 60 ? "…" : ""}`, profile.name || "익명");
    $("#noteText").value = "";
    $("#notePin").checked = false;
    toast("메모를 저장했습니다");
  } catch (err) {
    console.error(err);
    toast("메모를 저장하지 못했습니다", true);
  }
});

$("#noteList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const id = btn.closest(".note")?.dataset.id;
  const note = id ? room.notes?.[id] : null;
  if (!note) return;
  try {
    if (btn.dataset.act === "pin") {
      await update(withDB(`${roomPath}/notes/${id}`), { pinned: !note.pinned });
    } else if (btn.dataset.act === "delete") {
      if (!confirm("이 메모를 삭제할까요?")) return;
      await remove(withDB(`${roomPath}/notes/${id}`));
      toast("삭제했습니다");
    }
  } catch (err) {
    console.error(err);
    toast("변경하지 못했습니다", true);
  }
});

/* feed */
$("#feedForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("#feedText").value.trim();
  if (!text) return;
  logFeed(text, profile.name || "익명");
  $("#feedText").value = "";
});

/* room modal */
const roomModal = $("#roomModal");
function openRoomModal() {
  $("#roomInput").value = roomId;
  $("#roomTitle").value = room.meta?.name || "";
  roomModal.hidden = false;
  setTimeout(() => $("#roomInput").focus(), 50);
}
function closeRoomModal() { roomModal.hidden = true; }

$("#roomChip").addEventListener("click", openRoomModal);
$$("[data-close-modal]").forEach((el) => el.addEventListener("click", closeRoomModal));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !roomModal.hidden) closeRoomModal(); });

$("#roomJoin").addEventListener("click", () => {
  const code = $("#roomInput").value.trim().toLowerCase();
  if (!ROOM_RE.test(code)) { toast("방 코드는 영문 소문자·숫자·하이픈 1~40자입니다", true); return; }
  location.href = `${location.pathname}?room=${encodeURIComponent(code)}`;
});

$("#roomCreate").addEventListener("click", () => {
  const code = "office-" + Math.random().toString(36).slice(2, 6);
  location.href = `${location.pathname}?room=${code}`;
});

$("#roomTitleSave").addEventListener("click", async () => {
  const name = $("#roomTitle").value.trim();
  if (!name) { toast("방 이름을 입력해 주세요", true); return; }
  try {
    await update(withDB(`${roomPath}/meta`), { name });
    toast("방 이름을 저장했습니다");
    closeRoomModal();
  } catch (err) {
    console.error(err);
    toast("저장하지 못했습니다", true);
  }
});

/* copy buttons */
$("#copyLinkBtn").addEventListener("click", () =>
  copyText(`${location.origin}${location.pathname}?room=${encodeURIComponent(roomId)}`));
$("#inviteCopy").addEventListener("click", () => copyText($("#inviteUrl").textContent));
$$("[data-copy]").forEach((btn) => btn.addEventListener("click", () => {
  const el = document.getElementById(btn.dataset.copy);
  if (el) copyText(el.textContent);
}));

/* ---------- boot ---------- */
renderAll();
if (profile.name) {
  pushPresence();
  $("#profileOwner").value = profile.owner || "";
  $("#profileRole").value = profile.role || "";
  $("#profileName").value = profile.name;
} else {
  $("#profileCancel").hidden = true;
}
