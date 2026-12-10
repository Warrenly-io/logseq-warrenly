// Warrenly for Logseq: type /Warrenly, pick a video, insert it.
import { makeApi, connectStart, connectPoll } from "./api.js";
import { insertVideo, duration, todayJournal, cleanText } from "./insert.js";
import { syncNotes, markNotesSynced, refreshPage, insertHighlight, videoIdOfPage } from "./sync.js";
import { demoLogseq } from "./demo.js";

const DEMO = window.parent === window;   // opened in a plain browser: sample data, nothing written anywhere
const L = DEMO ? demoLogseq() : window.logseq;
const $ = (id) => document.getElementById(id);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const PAGE = 30;
const FILTER_KEY = "warrenly.filters";

const SETTINGS = [
  { key: "server", type: "string", default: "https://app.warrenly.io", title: "Warrenly server",
    description: "Your Warrenly address." },
  { key: "token", type: "string", default: "", title: "Token",
    description: "Filled in for you when you click Connect to Warrenly (type /Warrenly). Or paste one from Warrenly: account menu → Extension (connect by hand)." },
  { key: "includeTranscript", type: "boolean", default: true, title: "Put the transcript on video pages",
    description: "Embed + page adds the transcript as a folded block at the end of the page." },
  { key: "linkShows", type: "enum", enumChoices: ["Thumbnail", "Video player", "Nothing"], enumPicker: "select",
    default: "Thumbnail", title: "Embed + page: under the page link, show",
    description: "Thumbnail is best: a second video player of the same video (it appears in the page's Linked References) would take over the page's clickable timestamps." },
  { key: "thumbSize", type: "enum", enumChoices: ["Small", "Medium", "Large"], enumPicker: "select",
    default: "Medium", title: "Embed + page: thumbnail size",
    description: "Width of the thumbnail under the page link: Small 160px, Medium 240px, Large 320px. You can still drag a thumbnail's edge to resize it." },
  { key: "saveThumbs", type: "boolean", default: false, title: "Embed + page: save thumbnails into the graph",
    description: "Download each thumbnail into this graph's assets folder (assets/storages/logseq-warrenly/), so it shows offline. Off: the thumbnail loads from YouTube." },
  { key: "pickerThumbs", type: "enum", enumChoices: ["Small", "Medium", "Large"], enumPicker: "select",
    default: "Medium", title: "Picker thumbnail size",
    description: "Size of the thumbnails in the /Warrenly picker." },
  { key: "syncNotes", type: "boolean", default: true, title: "Sync My notes both ways",
    description: "On video pages, notes under My notes go to Warrenly as you write them, and Warrenly's notes come in when you open the page. If both changed, Warrenly's are kept and yours are saved in a folded block below them." },
  { key: "useMyTags", type: "boolean", default: false, title: "Use My Tags",
    description: "On: your Warrenly tags become real Logseq tags. Off: they're added as plain text, without #. The switch in the picker changes this too." },
];

const state = { target: null, items: [], total: 0, sel: -1, offset: 0, loading: false, req: 0, done: false, api: null, busy: false,
                mode: "videos" };   // "videos" or "highlights" (/Warrenly highlight)
const YT_LINK = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/;
const linkId = (q) => (String(q || "").match(YT_LINK) || [])[1] || null;

// ---------- setup ----------

async function main() {
  L.useSettingsSchema(SETTINGS);
  L.setMainUIInlineStyle({ position: "fixed", inset: 0, zIndex: 999 });
  L.Editor.registerSlashCommand("Warrenly", async (e) => {
    state.target = e.uuid;
    await L.Editor.exitEditingMode();
    open();
  });
  L.Editor.registerSlashCommand("Warrenly highlight", async (e) => {
    state.target = e.uuid;
    await L.Editor.exitEditingMode();
    open(false, "highlights");
  });
  L.Editor.registerSlashCommand("Warrenly refresh", async (e) => { await refreshHere(e.uuid); });
  L.App.registerCommandPalette?.({ key: "warrenly-highlight", label: "Warrenly: quote a highlight" }, async () => {
    state.target = (await L.Editor.getCurrentBlock())?.uuid || null;
    open(false, "highlights");
  });
  L.App.registerCommandPalette?.({ key: "warrenly-refresh", label: "Warrenly: refresh this video page" }, async () => {
    await refreshHere((await L.Editor.getCurrentBlock())?.uuid || null);
  });
  startNotesSync();
  L.App.registerCommandPalette?.({ key: "warrenly-insert", label: "Warrenly: insert a video" }, async () => {
    const b = await L.Editor.getCurrentBlock();
    state.target = b?.uuid || null;
    open();
  });
  try {
    const cfg = await L.App.getUserConfigs();
    setTheme(cfg?.preferredThemeMode);
  } catch { /* keep light */ }
  L.App.onThemeModeChanged?.(({ mode }) => setTheme(mode));
  L.App.registerCommandPalette?.({ key: "warrenly-connect", label: "Warrenly: connect to your Warrenly account" }, () => {
    state.target = null;
    open(true);
  });
  L.onSettingsChanged?.((now, before) => {
    state.api = null;
    if (now?.token !== before?.token || now?.server !== before?.server) startInbox();
  });
  startInbox();
}

function setTheme(mode) {
  document.documentElement.dataset.theme = mode === "dark" ? "dark" : "light";
}

function settings() {
  return L.settings || {};
}

function api() {
  if (!state.api) {
    const s = settings();
    state.api = makeApi({ server: s.server, token: s.token, demo: DEMO });
  }
  return state.api;
}

// ---------- open / close ----------

function open(forceSetup = false, mode = "videos") {
  setMode(mode);
  $("backdrop").hidden = false;
  L.showMainUI({ autoFocus: true });
  $("useMyTags").checked = !!settings().useMyTags;
  document.documentElement.dataset.thumbs = (settings().pickerThumbs || "Medium").toLowerCase();
  const ready = !forceSetup && (DEMO || (settings().token || "").trim());
  if (!ready) showSetup("start");
  $("setup").hidden = !!ready;
  $("list").hidden = $("count").hidden = !ready;
  select(-1);
  setTimeout(() => $("q").focus(), 30);
  if (!ready) return;
  loadMenus();
  reload();
}

async function close(cancelled = true) {
  stopConnect();
  $("backdrop").hidden = true;
  $("filters").hidden = true;
  $("filterBtn").setAttribute("aria-expanded", "false");
  L.hideMainUI({ restoreEditingCursor: false });
  if (cancelled && state.target) {
    try { await L.Editor.editBlock(state.target); } catch { /* block is gone */ }
  }
}

// ---------- filters (the same ones as the Warrenly app) ----------

const ADV = { tag: "fTag", transcript: "fTranscript", after: "fAfter", before: "fBefore", minLen: "fMinLen", maxLen: "fMaxLen", minViews: "fMinViews", channel: "fChannel" };
const FIELD_BOXES = () => $$("#filters input[data-field]");

function searchFields() {
  const on = FIELD_BOXES().filter((b) => b.checked).map((b) => b.dataset.field);
  return on.length === FIELD_BOXES().length ? "" : on.join(",");
}

function shortsValue() {
  return $("shorts").value || "include";
}

function filterParams() {
  const p = new URLSearchParams();
  const q = $("q").value.trim();
  // A pasted YouTube link finds that video whatever the filters say.
  if (linkId(q)) return new URLSearchParams({ q, status: "all", shorts: "include" });
  if (q) {
    p.set("q", q);
    if (searchFields()) p.set("fields", searchFields());
    if ($("fPartial").checked) p.set("partial", "true");
  }
  for (const [k, id] of Object.entries(ADV)) {
    const v = $(id).value.trim();
    if (v && !(k === "transcript" && v === "any")) p.set(k, v);
  }
  p.set("status", $("status").value);
  if ($("status").value !== "liked") {
    p.set("shorts", shortsValue());
    if ($("fLiked").checked) p.set("liked", "true");
  }
  return p;
}

function applyParams(params) {
  const g = (k) => params[k] ?? "";
  $("q").value = g("q");
  const f = g("fields");
  FIELD_BOXES().forEach((b) => (b.checked = !f || f.split(",").includes(b.dataset.field)));
  if (g("tag")) ensureTagOption(g("tag"));
  for (const [k, id] of Object.entries(ADV)) $(id).value = g(k) || (k === "transcript" ? "any" : "");
  $("fPartial").checked = g("partial") === "true";
  $("fLiked").checked = g("liked") === "true";
  $("status").value = g("status") || "active";
  $("shorts").value = g("shorts") || "include";
  syncLiked();
}

function chips() {
  const out = [];
  const q = $("q").value.trim();
  const st = $("status").value;
  if (st !== "active") out.push({ archived: "Archived", all: "History + archived", liked: "Liked videos" }[st]);
  if ($("fTag").value) out.push(`Tag: ${$("fTag").value}`);
  if ($("fChannel").value.trim()) out.push(`Channel: ${$("fChannel").value.trim()}`);
  const a = $("fAfter").value, b = $("fBefore").value;
  if (a || b) out.push(`Watched ${a ? `from ${a}` : ""}${a && b ? " " : ""}${b ? `to ${b}` : ""}`);
  const mn = $("fMinLen").value, mx = $("fMaxLen").value;
  if (mn || mx) out.push(`Length ${mn || 0}–${mx || "∞"} min`);
  if ($("fTranscript").value !== "any") out.push({ yes: "Has transcript", no: "No transcript", missing: "Transcript not fetched", na: "Transcript N/A" }[$("fTranscript").value]);
  if ($("fMinViews").value) out.push(`Watched ≥ ${$("fMinViews").value}×`);
  if ($("fLiked").checked && st !== "liked") out.push("Liked");
  if (q && $("fPartial").checked) out.push("Partial words");
  if (q && searchFields()) out.push(`In: ${searchFields().replaceAll(",", ", ")}`);
  if (linkId(q)) return ["YouTube link: filters ignored"];
  return out;
}

function filtersChanged() {
  if (state.mode === "highlights") return reload();
  if (!FIELD_BOXES().some((b) => b.checked)) FIELD_BOXES()[0].checked = true;   // never search nothing
  const c = chips();
  $("chips").hidden = !c.length;
  $("chips").replaceChildren(...c.map((t) => el("span", "chip", t)));
  $("filterDot").hidden = !c.length;
  if (!linkId($("q").value)) {   // a pasted link ignores the filters; don't save that as your filters
    const saved = Object.fromEntries(filterParams());
    delete saved.q;
    localStorage.setItem(FILTER_KEY, JSON.stringify(saved));
  }
  $("saved").value = "";
  reload();
}

function ensureTagOption(tag) {
  if (![...$("fTag").options].some((o) => o.value === tag)) $("fTag").append(new Option(tag, tag));
}

async function loadMenus() {
  try {
    const [tags, filters] = await Promise.all([api().tags(), api().filters()]);
    const cur = $("fTag").value;
    $("fTag").replaceChildren(new Option("Any", ""), ...tags.items.map((t) => new Option(`${t.tag} (${t.count})`, t.tag)));
    if (cur) { ensureTagOption(cur); $("fTag").value = cur; }
    state.saved = filters.items;
    $("saved").replaceChildren(new Option("Saved filters", ""), ...filters.items.map((f) => new Option(f.name, String(f.id))));
    $("saved").hidden = !filters.items.length;
  } catch (e) {
    console.warn("[Warrenly] menus", e);
  }
}

// ---------- the list ----------

function reload() {
  state.offset = 0; state.items = []; state.done = false; state.total = 0;
  $("list").replaceChildren();
  select(-1);
  return loadMore();
}

async function loadMore() {
  if (state.done) return;
  const req = ++state.req;
  state.loading = true;
  if (!state.items.length) $("count").textContent = "Loading…";
  const hl = state.mode === "highlights";
  const p = hl ? new URLSearchParams($("q").value.trim() ? { q: $("q").value.trim() } : {}) : filterParams();
  p.set("limit", PAGE); p.set("offset", state.offset);
  try {
    const res = hl ? await api().highlights(p) : await api().videos(p);
    if (req !== state.req) return;   // a newer search started meanwhile
    // A pasted link to a video that isn't in your library: offer it anyway, with YouTube's title.
    const id = !hl && linkId($("q").value);
    if (id && !res.items.length && !state.items.length) {
      const stub = await linkStub(id);
      if (req !== state.req) return;
      res.items = [stub]; res.total = 1;
    }
    state.total = res.total;
    state.offset += res.items.length;
    state.done = !res.items.length || state.offset >= res.total;
    const start = state.items.length;
    state.items.push(...res.items);
    $("list").querySelector(".more")?.remove();
    $("list").append(...res.items.map((v, i) => (hl ? hlRow(v, start + i) : row(v, start + i))));
    if (!state.done) $("list").append(el("li", "more", "Loading more…"));
    const noun = hl ? "highlight" : "video";
    $("count").textContent = state.items[0]?.stub ? "Not in your Warrenly library: you can still embed it."
      : state.total
      ? `${state.total.toLocaleString()} ${noun}${state.total === 1 ? "" : "s"}${res.highlightMatches ? ` · ${res.highlightMatches} highlight match${res.highlightMatches === 1 ? "" : "es"}` : ""}`
      : hl ? "No highlights match." : "No videos match.";
    if (state.sel < 0 && state.items.length) select(0, false);
  } catch (e) {
    if (req !== state.req) return;
    $("count").textContent = "";
    toast(e.message, true);
    if (e.status === 401) { showSetup("start"); $("setup").hidden = false; $("list").hidden = $("count").hidden = true; }
  } finally {
    if (req === state.req) state.loading = false;
  }
}

function row(v, i) {
  const li = el("li");
  li.setAttribute("role", "option");
  li.dataset.i = i;
  const th = el("div", "thumb");
  const img = el("img");
  img.loading = "lazy"; img.alt = "";
  img.src = `https://i.ytimg.com/vi/${encodeURIComponent(v.videoId)}/mqdefault.jpg`;
  img.onerror = () => img.remove();
  th.append(img);
  if (v.durationSeconds) th.append(el("span", "dur", duration(v.durationSeconds)));
  if (v.isShort) th.append(el("span", "short", "Short"));
  // Same badges as the Warrenly app: T = transcript saved, N/A = the video has no captions.
  if (v.hasTranscript) {
    const b = el("span", "tbadge", "T"); b.title = "Transcript saved"; th.append(b);
  } else if (v.noCaptions || v.unavailable) {
    const b = el("span", "tbadge na", "N/A");
    b.title = v.unavailable ? "Video unavailable: no transcript" : "This video has no captions, so there's no transcript";
    th.append(b);
  }
  const info = el("div", "info");
  info.append(el("div", "title", v.title || v.videoId));
  const when = v.lastWatchedAt ? `watched ${new Date(v.lastWatchedAt).toLocaleDateString()}` : v.likedAt ? `liked ${new Date(v.likedAt).toLocaleDateString()}` : "";
  info.append(el("div", "meta", [v.channel, when, v.viewCount > 1 ? `${v.viewCount}×` : ""].filter(Boolean).join(" · ")));
  if (v.myTags?.length || v.highlightMatch) {
    const tags = el("div", "tags");
    if (v.highlightMatch) tags.append(el("span", "hl", "Highlight match"));
    tags.append(...(v.myTags || []).map((t) => el("span", "chip", t)));
    info.append(tags);
  }
  li.append(th, info);
  li.onclick = () => select(i);
  li.ondblclick = () => { select(i); insert("embed"); };
  return li;
}

// A highlight row (/Warrenly highlight): the passage, your note, and where it's from.
function hlRow(h, i) {
  const li = el("li", "hlrow");
  li.setAttribute("role", "option");
  li.dataset.i = i;
  const th = el("div", "thumb");
  const img = el("img");
  img.loading = "lazy"; img.alt = "";
  img.src = `https://i.ytimg.com/vi/${encodeURIComponent(h.videoId)}/mqdefault.jpg`;
  img.onerror = () => img.remove();
  th.append(img);
  if (h.start != null) th.append(el("span", "dur", duration(h.start)));
  const info = el("div", "info");
  info.append(el("div", "quote", h.text));
  if (h.note) info.append(el("div", "hlnote", h.note));
  info.append(el("div", "meta", [h.title, h.channel].filter(Boolean).join(" · ")));
  li.append(th, info);
  li.onclick = () => select(i);
  li.ondblclick = () => { select(i); quote(); };
  return li;
}

async function linkStub(videoId) {
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  let title = "", channel = "";
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
    if (r.ok) { const j = await r.json(); title = j.title || ""; channel = j.author_name || ""; }
  } catch { /* offline: the id will do */ }
  return { videoId, url, title: title || videoId, channel, stub: true, myTags: [], tags: [] };
}

function select(i, scroll = true) {
  state.sel = i;
  $$("#list li[role=option]").forEach((li) => li.setAttribute("aria-selected", String(+li.dataset.i === i)));
  const v = state.items[i];
  const hl = state.mode === "highlights";
  $("picked").textContent = v ? (hl ? v.text : v.title || v.videoId) : hl ? "Pick a highlight" : "Pick a video";
  $("picked").classList.toggle("muted", !v);
  $("embedBtn").disabled = $("pageBtn").disabled = $("quoteBtn").disabled = !v || state.busy;
  if (v && scroll) $("list").querySelector(`li[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
}

// ---------- inserting ----------

async function insert(mode) {
  const v = state.items[state.sel];
  if (!v || state.busy) return;
  state.busy = true;
  select(state.sel);
  toast(mode === "page" ? "Making the page…" : "Embedding…");
  try {
    // The list has what an embed needs; a page needs the full record (notes, highlights, transcript…).
    // A pasted link that isn't in your library has only YouTube's title and channel.
    const full = mode === "page" && !v.stub ? await api().video(v.videoId) : v;
    const msg = await insertVideo(L, full, {
      mode, target: state.target,
      useMyTags: $("useMyTags").checked,
      includeTranscript: settings().includeTranscript !== false,
      linkShows: settings().linkShows || "Thumbnail",
      thumbSize: settings().thumbSize || "Medium",
      saveThumbs: !!settings().saveThumbs,
      onPageMade: (page, rec) => markNotesSynced(L, page, rec, syncState.graph),
    });
    hideToast();
    await close(false);
    L.UI.showMsg(msg, "success");
  } catch (e) {
    console.error("[Warrenly]", e);
    toast(e.message || String(e), true);
  } finally {
    state.busy = false;
    select(state.sel, false);
  }
}

// ---------- connecting with a button ----------
// Warrenly gives a code; the browser opens Warrenly's approval page; once you approve, the plugin collects its token.

const DEFAULT_SERVER = "https://app.warrenly.io";
const connecting = { run: 0, url: null };

function showSetup(which) {
  $("setupStart").hidden = which !== "start";
  $("setupWait").hidden = which !== "wait";
}

function stopConnect() {
  connecting.run++;
}

async function connect() {
  const run = ++connecting.run;
  const server = (settings().server || DEFAULT_SERVER).trim();
  $("connectBtn").disabled = true;
  try {
    const graph = DEMO ? "Demo graph" : (await L.App.getCurrentGraph().catch(() => null))?.name || "";
    const start = DEMO ? { code: "demo", userCode: "K7QM-4WTZ", url: `${server}/connect-logseq.html`, expiresIn: 600 }
      : await connectStart(server, graph);
    if (run !== connecting.run) return;
    connecting.url = start.url;
    $("userCode").textContent = start.userCode;
    $("waitNote").textContent = "Waiting for you to click Connect Logseq…";
    showSetup("wait");
    await L.App.openExternalLink(start.url);
    if (DEMO) return;
    const until = Date.now() + start.expiresIn * 1000;
    while (run === connecting.run && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 2000));
      if (run !== connecting.run) return;
      let r;
      try { r = await connectPoll(server, start.code); }
      catch (e) { if (e.status === 410) throw e; continue; }   // a network blip: keep waiting
      if (r.status === "ok") {
        await L.updateSettings({ token: r.token, server });
        state.api = null;
        L.UI.showMsg(`Connected to Warrenly${r.email ? ` as ${r.email}` : ""}.`, "success");
        $("setup").hidden = true;
        $("list").hidden = $("count").hidden = false;
        loadMenus();
        reload();
        setTimeout(() => $("q").focus(), 30);
        return;
      }
    }
    if (run === connecting.run) throw new Error("The connect link expired. Click Connect again.");
  } catch (e) {
    if (run !== connecting.run) return;
    showSetup("start");
    toast(e.message || String(e), true);
  } finally {
    $("connectBtn").disabled = false;
  }
}

// ---------- videos sent from Warrenly (Share → Send to Logseq) ----------
// The plugin waits on Warrenly's inbox; anything sent is added to today's journal.

const inbox = { run: 0, abort: null };

function startInbox() {
  const run = ++inbox.run;
  inbox.abort?.abort();
  if (DEMO || !(settings().token || "").trim()) return;
  inboxLoop(run);
}

async function inboxLoop(run) {
  const graph = (await L.App.getCurrentGraph().catch(() => null))?.name || "";
  let delay = 5000;
  while (run === inbox.run) {
    inbox.abort = new AbortController();
    try {
      const res = await api().inbox(25, graph, inbox.abort.signal);
      delay = 5000;
      for (const item of res.items || []) {
        if (run !== inbox.run) return;
        await addSent(item);
      }
    } catch (e) {
      if (run !== inbox.run || e.name === "AbortError") return;
      if (e.status === 401) { console.warn("[Warrenly] token not accepted; Send to Logseq is paused until you connect again"); return; }
      await new Promise((r) => setTimeout(r, delay));   // Warrenly unreachable (offline?): try again, less often
      delay = Math.min(delay * 2, 5 * 60 * 1000);
    }
  }
}

async function addSent(item) {
  try {
    // The full record has what a page needs; a video that isn't in your library still gets an embed.
    let v;
    try { v = await api().video(item.videoId); } catch { v = null; }
    if (!v) v = { videoId: item.videoId, title: item.title || item.videoId, channel: item.channel || "" };
    const page = await todayJournal(L);
    const msg = await insertVideo(L, v, {
      mode: item.mode === "page" ? "page" : "embed", target: null, page,
      useMyTags: !!settings().useMyTags,
      includeTranscript: settings().includeTranscript !== false,
      linkShows: settings().linkShows || "Thumbnail",
      thumbSize: settings().thumbSize || "Medium",
      saveThumbs: !!settings().saveThumbs,
      onPageMade: (pg, rec) => markNotesSynced(L, pg, rec, syncState.graph),
    });
    await api().inboxDone(item.id).catch(() => {});
    const text = msg.replace(" linked it here.", " linked it in today's journal.").replace(/^Embedded (".*?")\./, "Added $1 to today's journal.");
    L.UI.showMsg(`Warrenly: ${text}`, "success");
  } catch (e) {
    // Not marked done: Warrenly offers it again in a couple of minutes.
    console.error("[Warrenly] couldn't add a sent video", e);
    L.UI.showMsg(`Warrenly: couldn't add "${item.title || item.videoId}" to today's journal. ${e.message || ""}`, "error");
  }
}

// ---------- /Warrenly highlight ----------

function setMode(mode) {
  state.mode = mode;
  const hl = mode === "highlights";
  document.documentElement.dataset.mode = mode;
  $("q").placeholder = hl ? "Search your highlights…" : "Search your videos…";
  if (hl) { $("filters").hidden = true; $("filterBtn").setAttribute("aria-expanded", "false"); }
  $("chips").hidden = hl || !chips().length;
}

async function quote() {
  const h = state.items[state.sel];
  if (!h || state.busy) return;
  state.busy = true;
  select(state.sel);
  try {
    const msg = await insertHighlight(L, h, { target: state.target });
    await close(false);
    L.UI.showMsg(msg, "success");
  } catch (e) {
    console.error("[Warrenly]", e);
    toast(e.message || String(e), true);
  } finally {
    state.busy = false;
    select(state.sel, false);
  }
}

// ---------- /Warrenly refresh ----------

async function refreshHere(blockUuid) {
  if (!DEMO && !(settings().token || "").trim()) { open(true); return; }
  try {
    const b = blockUuid ? await L.Editor.getBlock(blockUuid) : null;
    const page = b?.page?.id ? await L.Editor.getPage(b.page.id) : await L.Editor.getCurrentPage();
    if (!page) throw new Error("Open a video page first.");
    L.UI.showMsg("Warrenly: refreshing…");
    const msg = await refreshPage(L, api(), page, {
      graph: syncState.graph, useMyTags: !!settings().useMyTags, includeTranscript: settings().includeTranscript !== false,
    });
    L.UI.showMsg(msg, "success");
  } catch (e) {
    console.error("[Warrenly]", e);
    L.UI.showMsg(`Warrenly: ${e.message || e}`, "error");
  }
}

// ---------- My notes, both ways ----------
// Logseq tells the plugin which blocks changed; a few seconds after you stop typing, each changed video page's
// notes are compared with what was last synced and sent to Warrenly if they changed. Opening a video page
// brings in notes changed in Warrenly.

const syncState = { graph: "", pending: new Set(), timer: null, chain: Promise.resolve() };

const syncOn = () => settings().syncNotes !== false && (DEMO || (settings().token || "").trim());

async function startNotesSync() {
  const graphName = async () => { syncState.graph = (await L.App.getCurrentGraph?.().catch(() => null))?.name || ""; };
  await graphName();
  L.App.onCurrentGraphChanged?.(graphName);
  L.DB?.onChanged?.(({ blocks }) => {
    if (!syncOn()) return;
    for (const b of blocks || []) {
      const pid = b?.page?.id ?? b?.page;
      if (pid != null) syncState.pending.add(pid);
    }
    clearTimeout(syncState.timer);
    syncState.timer = setTimeout(flushNotes, 3000);
  });
  L.App.onRouteChanged?.(({ path, template }) => {
    if (!syncOn() || !/^\/page\//.test(template || "")) return;
    const key = decodeURIComponent(String(path || "").replace(/^\/page\//, ""));
    if (key) queueSync(key, true);
  });
}

function flushNotes() {
  const ids = [...syncState.pending];
  syncState.pending.clear();
  for (const id of ids) queueSync(id, false);
}

// One sync at a time, so a sync never races another (or the plugin's own writes).
function queueSync(pageKey, pull) {
  syncState.chain = syncState.chain.then(async () => {
    try {
      const page = await L.Editor.getPage(pageKey);
      if (!page) return;
      const videoId = await videoIdOfPage(L, page);
      if (!videoId) return;
      const r = await syncNotes(L, api(), page, videoId, { graph: syncState.graph, force: pull });
      if (r === "pulled") L.UI.showMsg("Warrenly: My notes updated from Warrenly.");
      if (r === "both") L.UI.showMsg("Warrenly: these notes changed here and in Warrenly. Warrenly's are on the page; yours are in the folded block below them.", "warning");
    } catch (e) {
      if (e?.status !== 404) console.warn("[Warrenly] notes sync", e);
    }
  });
  return syncState.chain;
}

// ---------- small helpers ----------

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

let toastTimer;
function toast(msg, error = false) {
  clearTimeout(toastTimer);
  $("toast").textContent = msg;
  $("toast").classList.toggle("error", error);
  $("toast").hidden = false;
  toastTimer = setTimeout(hideToast, error ? 6000 : 3000);
}
function hideToast() { $("toast").hidden = true; }

// ---------- events ----------

let searchTimer;
$("q").addEventListener("input", () => {
  clearTimeout(searchTimer);
  // A pasted YouTube link searches right away.
  searchTimer = setTimeout(filtersChanged, linkId($("q").value) ? 0 : 250);
});
$("filterBtn").onclick = () => {
  const show = $("filters").hidden;
  $("filters").hidden = !show;
  $("filterBtn").setAttribute("aria-expanded", String(show));
};
$("filters").addEventListener("change", filtersChanged);
$("fChannel").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(filtersChanged, 400); });
// Liked videos come from YouTube likes, which the Shorts choice and "Liked only" don't apply to.
function syncLiked() {
  const liked = $("status").value === "liked";
  $("shorts").disabled = $("fLiked").disabled = liked;
}
$("status").addEventListener("change", syncLiked);
$("shorts").addEventListener("change", filtersChanged);
$("clearBtn").onclick = () => { applyParams({ q: $("q").value }); filtersChanged(); };
$("saved").onchange = () => {
  const f = (state.saved || []).find((x) => String(x.id) === $("saved").value);
  if (!f) return;
  applyParams(f.params);
  filtersChanged();
  $("saved").value = String(f.id);
};
$("closeBtn").onclick = () => close();
$("settingsBtn").onclick = () => { close(); L.showSettingsUI(); };
$("connectBtn").onclick = () => connect();
$("reopenBtn").onclick = () => { if (connecting.url) L.App.openExternalLink(connecting.url); };
$("cancelConnect").onclick = () => { stopConnect(); showSetup("start"); };
$("embedBtn").onclick = () => insert("embed");
$("quoteBtn").onclick = () => quote();
$("pageBtn").onclick = () => insert("page");
$("useMyTags").onchange = () => L.updateSettings({ useMyTags: $("useMyTags").checked });
$("backdrop").addEventListener("mousedown", (e) => { if (e.target === $("backdrop")) close(); });
$("list").addEventListener("scroll", () => {
  const l = $("list");
  if (!state.loading && !state.done && l.scrollTop + l.clientHeight > l.scrollHeight - 200) loadMore();
});

document.addEventListener("keydown", (e) => {
  if ($("backdrop").hidden) return;
  if (e.key === "Escape") { e.preventDefault(); if (!$("filters").hidden) $("filterBtn").click(); else close(); return; }
  const inField = e.target.matches?.("input:not(#q), select");
  if (inField) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const n = state.items.length;
    if (!n) return;
    const next = Math.min(n - 1, Math.max(0, state.sel + (e.key === "ArrowDown" ? 1 : -1)));
    select(next);
    if (next >= n - 3 && !state.loading && !state.done) loadMore();
  } else if (e.key === "Enter" && state.sel >= 0) {
    e.preventDefault();
    if (state.mode === "highlights") quote();
    else insert(e.shiftKey ? "page" : "embed");
  }
});

// Restore the last filters (not the search words).
try { applyParams(JSON.parse(localStorage.getItem(FILTER_KEY) || "{}")); } catch { /* ignore */ }
{
  const c = chips();
  $("chips").hidden = !c.length;
  $("chips").replaceChildren(...c.map((t) => el("span", "chip", t)));
  $("filterDot").hidden = !c.length;
}

if (DEMO) main().then(async () => {
  state.target = (await L.Editor.getCurrentBlock()).uuid;
  window.warrenlyDemo = { addSent, queueSync, refreshHere, open, L, api };   // try a video "sent from Warrenly": warrenlyDemo.addSent({ id: 1, videoId, mode })
  open(new URLSearchParams(location.search).has("connect"));   // ?connect shows the Connect screen
});
else L.ready(main).catch(console.error);
