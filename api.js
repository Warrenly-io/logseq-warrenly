// Warrenly API client. Uses the personal token from Warrenly's account menu → Extension token.
import { SAMPLE_VIDEOS, SAMPLE_TAGS, SAMPLE_FILTERS } from "./sample.js";

export class WarrenlyError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function makeApi({ server, token, demo = false }) {
  if (demo) return demoApi();
  const base = (server || "").trim().replace(/\/+$/, "");

  async function get(path) {
    let res;
    try {
      res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    } catch {
      throw new WarrenlyError(`Can't reach ${base}. Check the server URL in the plugin settings.`, 0);
    }
    if (res.status === 401) throw new WarrenlyError("Warrenly didn't accept the token. Copy a fresh one from Warrenly → Extension token.", 401);
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json()).detail; } catch { /* not JSON */ }
      throw new WarrenlyError(typeof detail === "string" && detail ? detail : `Warrenly returned ${res.status}.`, res.status);
    }
    return res.json();
  }

  async function post(path, body) {
    let res;
    try {
      res = await fetch(base + path, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                                       body: JSON.stringify(body || {}) });
    } catch {
      throw new WarrenlyError(`Can't reach ${base}.`, 0);
    }
    if (!res.ok) throw new WarrenlyError(`Warrenly returned ${res.status}.`, res.status);
    return res.json().catch(() => ({}));
  }

  return {
    // Videos sent from Warrenly's Share → Send to Logseq. Waits up to `wait` seconds for one to arrive.
    async inbox(wait, graph, signal) {
      const p = new URLSearchParams({ wait: String(wait) });
      if (graph) p.set("graph", graph);
      let res;
      try {
        res = await fetch(`${base}/api/logseq/inbox?${p}`, { headers: { Authorization: `Bearer ${token}` }, signal });
      } catch (e) {
        if (e.name === "AbortError") throw e;
        throw new WarrenlyError(`Can't reach ${base}.`, 0);
      }
      if (!res.ok) throw new WarrenlyError(`Warrenly returned ${res.status}.`, res.status);
      return res.json();
    },
    inboxDone: (id) => post(`/api/logseq/inbox/${encodeURIComponent(id)}/done`),
    // params: URLSearchParams of the app's own filter names. status=liked lists liked videos instead.
    videos(params) {
      const p = new URLSearchParams(params);
      if (p.get("status") === "liked") {
        p.delete("status"); p.delete("shorts"); p.delete("liked");
        return get(`/api/likes?${p}`);
      }
      return get(`/api/videos?${p}`);
    },
    video: (id) => get(`/api/videos/${encodeURIComponent(id)}`),
    tags: () => get("/api/tags"),
    filters: () => get("/api/filters"),
    highlights: (params) => get(`/api/highlights?${new URLSearchParams(params)}`),
    // My Notes on a video (empty text deletes them). Returns { ok, text }.
    async saveNotes(id, text, v) {
      let res;
      try {
        res = await fetch(`${base}/api/videos/${encodeURIComponent(id)}/notes`, {
          method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ text, title: v?.title || null, channel: v?.channel || null }),
        });
      } catch {
        throw new WarrenlyError(`Can't reach ${base}.`, 0);
      }
      if (!res.ok) {
        let detail = "";
        try { detail = (await res.json()).detail; } catch { /* not JSON */ }
        throw new WarrenlyError(typeof detail === "string" && detail ? detail : `Warrenly returned ${res.status}.`, res.status);
      }
      return res.json();
    },
  };
}

// Connecting with a button: Warrenly gives a code, you approve it in the browser, the plugin collects its token.
export async function connectStart(server, graph) {
  const base = (server || "").trim().replace(/\/+$/, "");
  let res;
  try {
    res = await fetch(`${base}/api/logseq/connect/start`, { method: "POST", headers: { "Content-Type": "application/json" },
                                                           body: JSON.stringify({ graph: graph || null }) });
  } catch {
    throw new WarrenlyError(`Can't reach ${base}. Check the server address in the plugin settings.`, 0);
  }
  if (!res.ok) throw new WarrenlyError(`Warrenly returned ${res.status}.`, res.status);
  return res.json();
}

// { status: "pending" } until you approve, then { status: "ok", token, email }. Throws 410 once the code expires.
export async function connectPoll(server, code) {
  const base = (server || "").trim().replace(/\/+$/, "");
  const res = await fetch(`${base}/api/logseq/connect/poll`, { method: "POST", headers: { "Content-Type": "application/json" },
                                                              body: JSON.stringify({ code }) });
  if (res.status === 410) throw new WarrenlyError("The connect link expired. Click Connect again.", 410);
  if (!res.ok) throw new WarrenlyError(`Warrenly returned ${res.status}.`, res.status);
  return res.json();
}

// Sample data for trying the picker in a plain browser, outside Logseq.
function demoApi() {
  const wait = (v) => new Promise((r) => setTimeout(() => r(structuredClone(v)), 150));
  return {
    videos(params) {
      const p = new URLSearchParams(params);
      const q = (p.get("q") || "").toLowerCase();
      const tag = p.get("tag");
      // Like the server: a YouTube link finds that one video.
      const link = q.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/i);
      if (link) {
        const hit = SAMPLE_VIDEOS.filter((v) => v.videoId.toLowerCase() === link[1].toLowerCase());
        return wait({ total: hit.length, items: hit });
      }
      let items = SAMPLE_VIDEOS.filter((v) =>
        (!q || `${v.title} ${v.channel}`.toLowerCase().includes(q)) &&
        (!tag || v.myTags.includes(tag)) &&
        (p.get("shorts") !== "exclude" || !v.isShort) &&
        (p.get("shorts") !== "only" || v.isShort) &&
        (p.get("status") !== "liked" || v.liked));
      const offset = +(p.get("offset") || 0), limit = +(p.get("limit") || 30);
      return wait({ total: items.length, items: items.slice(offset, offset + limit) });
    },
    video: (id) => wait(SAMPLE_VIDEOS.find((v) => v.videoId === id)),
    tags: () => wait({ items: SAMPLE_TAGS }),
    filters: () => wait({ items: SAMPLE_FILTERS }),
    highlights(params) {
      const q = (new URLSearchParams(params).get("q") || "").toLowerCase();
      const items = SAMPLE_VIDEOS.flatMap((v) => (v.highlights || []).map((h) => ({ ...h, videoId: v.videoId, title: v.title, channel: v.channel, isShort: v.isShort })))
        .filter((h) => !q || `${h.text} ${h.note}`.toLowerCase().includes(q));
      return wait({ total: items.length, items });
    },
    async saveNotes(id, text) {
      const v = SAMPLE_VIDEOS.find((x) => x.videoId === id);
      if (v) v.notes = text.trim();
      return wait({ ok: true, text: text.trim() });
    },
    inbox: () => new Promise(() => {}),
    inboxDone: () => wait({ ok: true }),
  };
}
