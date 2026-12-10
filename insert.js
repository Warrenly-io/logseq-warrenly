// Writing a Warrenly video into Logseq: an embed block, or an embed linked to a page about the video.
// Works in both kinds of Logseq 2.x graph: database graphs and Markdown-file graphs.
//
// Tag rules:
//   YouTube tags: always plain text, commas between them, never "#".
//   My Tags, switch on: real Logseq tags.  Switch off: plain text, commas, no "#".

const TASK = /^(TODO|DOING|DONE|LATER|NOW|WAITING|WAIT|CANCELED|CANCELLED|IN-PROGRESS)(\s)/;
const TRANSCRIPT_LIMIT = 150_000;   // characters; the rest stays in Warrenly
const TRANSCRIPT_CHUNK = 1_500;     // characters per transcript block

// ---------- text helpers ----------

// Text from YouTube or Warrenly, made safe to drop into a Logseq block: no hashtags (the words stay),
// no accidental properties, page links, block refs, macros or tasks.
export function cleanText(s, { keepTasks = false } = {}) {
  let t = String(s ?? "")
    .replace(/(^|[^\p{L}\p{N}&/])#(?=[\p{L}\p{N}_])/gu, "$1")
    .replace(/::/g, ":")
    .replace(/\[\[/g, "[").replace(/\]\]/g, "]")
    .replace(/\(\(/g, "(").replace(/\)\)/g, ")")
    .replace(/\{\{/g, "{").replace(/\}\}/g, "}")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+/, "• ")
    .trim();
  if (!keepTasks) t = t.replace(TASK, (_, w, sp) => w.toLowerCase() + sp);
  return t;
}

// Each non-empty line becomes one block (a line starting with "- " inside a block would split it).
export function lines(s, opts) {
  return String(s ?? "").split(/\r?\n/).map((l) => cleanText(l, opts)).filter(Boolean);
}

export function pageName(title) {
  const n = cleanText(title)
    .replace(/[/\\]/g, "-")                 // "/" would make a namespace page
    .replace(/[[\]#^|{}]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+/, "")
    .trim()
    .slice(0, 120)
    .trim();
  return n || "YouTube video";
}

export function duration(sec) {
  if (sec == null) return "";
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

const date = (iso) => (iso ? iso.slice(0, 10) : "");
const plainList = (tags) => (tags || []).map((t) => cleanText(t)).filter(Boolean).join(", ");
export const stamp = (sec) => (sec == null ? "" : `{{youtube-timestamp ${Math.max(0, Math.floor(sec))}}} `);
export const embed = (v) => `{{video ${v.url || `https://www.youtube.com/watch?v=${v.videoId}`}}}`;

// Everything the plugin brings into Logseq is tagged #Warrenly (a real tag in both kinds of graph).
export const WARRENLY_TAG = "Warrenly";
export const NOTES_HEADING = "**My notes**";
export const HIGHLIGHTS_HEADING = "**Highlights**";
export const TRANSCRIPT_HEADING = "**Transcript**";

// "#word" or "#[[two words]]" for file graphs.
export function fileTag(t) {
  return /^[\p{L}\p{N}_-]+$/u.test(t) ? `#${t}` : `#[[${t}]]`;
}

export function myTagsOf(v) {
  return [...new Set((v.myTags || []).map((t) => String(t).trim()).filter(Boolean))];
}

// "[1:23] text" lines → blocks of about TRANSCRIPT_CHUNK characters, each starting at its first timestamp.
export function transcriptBlocks(text) {
  const src = String(text || "");
  const chunks = [];
  let cur = null;
  for (const raw of src.slice(0, TRANSCRIPT_LIMIT).split(/\r?\n/)) {
    const m = raw.match(/^\s*\[(\d+(?::\d{1,2}){1,2})\]\s*(.*)$/);
    const sec = m ? m[1].split(":").reduce((a, b) => a * 60 + +b, 0) : null;
    const said = cleanText(m ? m[2] : raw);
    if (!said) continue;
    if (!cur || cur.text.length >= TRANSCRIPT_CHUNK) {
      cur = { start: sec, text: "" };
      chunks.push(cur);
    }
    if (cur.start == null) cur.start = sec;
    cur.text += (cur.text ? " " : "") + said;
  }
  const out = chunks.map((c) => ({ content: `${stamp(c.start)}${c.text}` }));
  if (src.length > TRANSCRIPT_LIMIT) out.push({ content: "(Transcript shortened here. The full transcript is in Warrenly.)" });
  return out;
}

// ---------- Logseq helpers ----------

async function blockText(E, uuid) {
  const b = await E.getBlock(uuid);
  return b ? String(b.content ?? b.title ?? "") : null;
}

// Put content in the block /Warrenly was typed in when it's empty; otherwise in a new block right below it.
// With no block (a video sent from Warrenly): at the end of `page`, filling its empty first block if that's all it has.
export async function placeBlock(E, target, content, page) {
  if (!target && page) {
    const id = page.uuid || page.name;
    const tree = (await E.getPageBlocksTree(id)) || [];
    const only = tree.length === 1 && !tree[0].children?.length ? tree[0] : null;
    if (only && !String(only.content ?? only.title ?? "").trim()) {
      await E.updateBlock(only.uuid, content);
      return only.uuid;
    }
    const b = await E.appendBlockInPage(id, content);
    if (!b) throw new Error("Logseq could not add a block to today's journal.");
    return b.uuid;
  }
  const existing = target ? await blockText(E, target) : null;
  if (existing !== null && !existing.trim()) {
    await E.updateBlock(target, content);
    return target;
  }
  if (existing !== null) {
    const b = await E.insertBlock(target, content, { sibling: true });
    return b.uuid;
  }
  // No block to anchor to (it was deleted meanwhile): add to the current page.
  const cur = await E.getCurrentPage();
  if (!cur) throw new Error("Open a page first, then type /Warrenly.");
  const b = await E.appendBlockInPage(cur.uuid || cur.name, content);
  return b.uuid;
}

// Real tags in a database graph. Returns the names that could not be made into tags.
export async function addDbTags(E, uuid, tags) {
  const failed = [];
  for (const name of tags) {
    try {
      let tag = await E.getTag(name);
      if (!tag) tag = await E.createTag(name);
      if (!tag) throw new Error("no tag");
      await E.addBlockTag(uuid, tag.uuid);
    } catch (e) {
      console.warn("[Warrenly] could not tag with", name, e);
      failed.push(name);
    }
  }
  return failed;
}

// Is this existing page the page for this video? Its url / warrenly-id property, or its embed, names the video.
export async function isPageFor(E, page, videoId) {
  const has = (x) => { try { return JSON.stringify(x ?? "").includes(videoId); } catch { return false; } };
  if (has(await E.getPageProperties(page.uuid || page.name).catch(() => null))) return true;
  return has(await E.getPageBlocksTree(page.uuid || page.name).catch(() => null));
}

export function videoProps(v, { useMyTags, isDb }) {
  const p = {
    url: v.url || `https://www.youtube.com/watch?v=${v.videoId}`,
    channel: cleanText(v.channel),
    published: date(v.publishedAt),
    length: duration(v.durationSeconds),
    "first-watched": date(v.firstWatchedAt),
    "last-watched": date(v.lastWatchedAt),
    "times-watched": v.viewCount || "",
    "watch-time": v.totalWatchedSeconds ? duration(v.totalWatchedSeconds) : "",
    liked: v.liked ? "yes" : "",
    "youtube-tags": plainList(v.tags),
    "warrenly-id": v.videoId,
  };
  const mine = myTagsOf(v);
  if (mine.length && !useMyTags) p["my-tags"] = plainList(mine);
  // File graph: the page's tags:: property makes real tags: Warrenly always, My Tags with the switch on.
  // (Database graphs: addDbTags.)
  if (!isDb) p.tags = [WARRENLY_TAG, ...(useMyTags ? mine : [])].map((t) => `[[${t}]]`).join(", ");
  for (const k of Object.keys(p)) if (p[k] === "" || p[k] == null) delete p[k];
  return p;
}

function pageBody(v, { includeTranscript }) {
  const out = [];
  // "2:15 Yeast vs bacteria" in a description becomes a clickable timestamp.
  const desc = lines(v.description).map((l) => l.replace(/^(\d{1,2}(?::\d{2}){1,2})\s+(?=\S)/,
    (_, t) => stamp(t.split(":").reduce((a, b) => a * 60 + +b, 0))));
  if (desc.length) out.push({ content: "**Description**", children: desc.map((content) => ({ content })) });
  if (v.chapters?.length) {
    out.push({ content: "**Chapters**", children: v.chapters.map((c) => ({ content: `${stamp(c.start)}${cleanText(c.title)}` })) });
  }
  // Always there, even empty: notes written under it go back to Warrenly's My Notes (two-way sync).
  const notes = lines(v.notes, { keepTasks: true });
  out.push({ content: NOTES_HEADING, children: notes.map((content) => ({ content })) });
  if (v.highlights?.length) {
    out.push({ content: HIGHLIGHTS_HEADING, children: v.highlights.map((h) => ({
      content: `${stamp(h.start)}${cleanText(h.text)}`,
      children: lines(h.note, { keepTasks: true }).map((content) => ({ content })),
    })) });
  }
  if (v.pinnedComment?.text) {
    const by = v.pinnedComment.author ? ` (${cleanText(v.pinnedComment.author)})` : "";
    out.push({ content: `**Pinned comment**${by}`, children: lines(v.pinnedComment.text).map((content) => ({ content })) });
  }
  if (includeTranscript && v.transcript) {
    const t = transcriptBlocks(v.transcript);
    if (t.length) out.push({ content: TRANSCRIPT_HEADING, children: t });
  }
  return out;
}

export async function setProps(E, uuid, props) {
  for (const [k, val] of Object.entries(props)) await E.upsertBlockProperty(uuid, k, val);
}

// Find the video's page, or make it. Existing pages get fresh properties; their body is left alone,
// so anything written there in Logseq is kept.
async function videoPage(L, v, opts) {
  const E = L.Editor;
  const props = videoProps(v, opts);
  const base = pageName(v.title || v.videoId);
  const names = [base, `${base} (${v.videoId})`.slice(0, 140)];

  for (const name of names) {
    const page = await E.getPage(name);
    if (page && !(await isPageFor(E, page, v.videoId))) continue;   // that name belongs to something else
    if (page) {
      if (opts.isDb) {
        await setProps(E, page.uuid, props);
      } else {
        const first = (await E.getPageBlocksTree(page.uuid || page.name))?.[0];
        if (first?.preBlock || first?.["pre-block?"]) await setProps(E, first.uuid, props);
      }
      const failed = opts.isDb ? await addDbTags(E, page.uuid, [WARRENLY_TAG, ...(opts.useMyTags ? myTagsOf(v) : [])]) : [];
      return { name: page.originalName || page.title || page.name || name, uuid: page.uuid, created: false, failed };
    }

    const created = opts.isDb
      ? await E.createPage(name, {}, { redirect: false })
      : await E.createPage(name, props, { redirect: false, format: "markdown" });
    if (!created) throw new Error(`Logseq could not create the page "${name}".`);
    let failed = [];
    if (opts.isDb) {
      await setProps(E, created.uuid, props);
      failed = await addDbTags(E, created.uuid, [WARRENLY_TAG, ...(opts.useMyTags ? myTagsOf(v) : [])]);
    }
    const pageId = created.uuid || name;
    // A database page starts with one empty block; use it for the embed instead of leaving it blank.
    const tree = (await E.getPageBlocksTree(pageId)) || [];
    const blank = tree.find((b) => !b.preBlock && !b["pre-block?"] && !String(b.content ?? b.title ?? "").trim());
    let first;
    if (blank) { await E.updateBlock(blank.uuid, embed(v)); first = blank.uuid; }
    else first = (await E.appendBlockInPage(pageId, embed(v))).uuid;

    const body = pageBody(v, opts);
    if (body.length) {
      const res = await E.insertBatchBlock(first, body, { sibling: true });
      const all = (await E.getPageBlocksTree(pageId)) || res || [];
      const tr = all.find((b) => String(b.content ?? b.title ?? "").startsWith(TRANSCRIPT_HEADING));
      if (tr) await E.setBlockCollapsed(tr.uuid, true);
    }
    return { name: created.originalName || created.title || created.name || name, uuid: created.uuid, created: true, failed };
  }
  throw new Error("Could not find a free page name for this video.");
}

// ---------- the two actions ----------

export const THUMB_WIDTHS = { Small: 160, Medium: 240, Large: 320 };
const PLUGIN_ID = "logseq-warrenly";   // package.json logseq.id: Logseq stores our files under assets/storages/<id>/

// Download the thumbnail into the graph (assets/storages/logseq-warrenly/<videoId>.jpg) through Logseq's
// plugin storage, so it shows offline. Returns the image path to use, or null if it couldn't be saved.
async function savedThumb(L, videoId) {
  const storage = L.Assets?.makeSandboxStorage?.();
  if (!storage) return null;
  const file = `${videoId.replace(/[^\w-]/g, "")}.jpg`;
  const path = `../assets/storages/${PLUGIN_ID}/${file}`;
  try {
    if (await storage.hasItem(file)) return path;
    const res = await fetch(`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`);
    if (!res.ok) throw new Error(`thumbnail ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Node's Buffer shape: Logseq writes it as binary, and it survives the trip from the plugin to Logseq.
    await storage.setItem(file, { type: "Buffer", data: Array.from(bytes) });
    return path;
  } catch (e) {
    console.warn("[Warrenly] could not save the thumbnail", e);
    return null;
  }
}

/**
 * mode: "embed" | "page".  target: uuid of the block /Warrenly was typed in.
 * page: with no target, the page to add it to (today's journal, for videos sent from Warrenly).
 * Returns a short message for the user.
 */
export async function insertVideo(L, v, { mode, target, page: intoPage, useMyTags, includeTranscript, linkShows = "Thumbnail",
                                         thumbSize = "Medium", saveThumbs = false, onPageMade }) {
  const E = L.Editor;
  const isDb = !!(await L.App.checkCurrentIsDbGraph?.());
  const title = cleanText(v.title) || v.videoId;
  const channel = v.channel ? ` · ${cleanText(v.channel)}` : "";
  const mine = myTagsOf(v);

  if (mode === "page") {
    const page = await videoPage(L, v, { useMyTags, includeTranscript, isDb });
    if (page.created) await onPageMade?.(page, v);
    // Logseq keeps one YouTube player per video id. A second player of the same video (this block, shown
    // under the page's Linked References) takes over the page's timestamps, so by default show a thumbnail.
    let extra = "", thumbNote = "";
    if (linkShows === "Video player") extra = `\n${embed(v)}`;
    else if (linkShows !== "Nothing") {
      const local = saveThumbs ? await savedThumb(L, v.videoId) : null;
      if (saveThumbs && !local) thumbNote = " The thumbnail couldn't be saved into the graph, so it links to YouTube's copy.";
      const src = local || `https://i.ytimg.com/vi/${encodeURIComponent(v.videoId)}/mqdefault.jpg`;
      extra = `\n![${title.replace(/[[\]]/g, "")}](${src}){:width ${THUMB_WIDTHS[thumbSize] || THUMB_WIDTHS.Medium}}`;
    }
    const link = await placeBlock(E, target, `[[${page.name}]]${channel}${isDb ? "" : ` ${fileTag(WARRENLY_TAG)}`}${extra}`, intoPage);
    const failed = [...page.failed, ...(isDb ? await addDbTags(E, link, [WARRENLY_TAG]) : [])];
    return note(`${page.created ? "Made" : "Updated"} the page "${page.name}" and linked it here.${thumbNote}`, [...new Set(failed)]);
  }

  // Embed: title (searchable) and the video; My Tags as real tags or as plain text.
  let content = `${title}${channel}${isDb ? "" : ` ${fileTag(WARRENLY_TAG)}`}\n${embed(v)}`;
  if (mine.length && !useMyTags) content += `\nmy tags: ${plainList(mine)}`;
  if (mine.length && useMyTags && !isDb) content += `\n${mine.map(fileTag).join(" ")}`;
  const uuid = await placeBlock(E, target, content, intoPage);
  const failed = isDb ? await addDbTags(E, uuid, [WARRENLY_TAG, ...(useMyTags ? mine : [])]) : [];
  return note(`Embedded "${title}".`, failed);
}

function note(msg, failed) {
  return failed?.length ? `${msg} Couldn't make these into tags: ${failed.join(", ")}.` : msg;
}

// ---------- today's journal ----------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");

// A date in Logseq's journal title format (date-fns tokens, e.g. "MMM do, yyyy", "yyyy-MM-dd", "EEE, dd.MM.yyyy").
export function formatJournalDate(d, fmt = "MMM do, yyyy") {
  const p2 = (n) => String(n).padStart(2, "0");
  const map = {
    yyyy: d.getFullYear(), yy: String(d.getFullYear()).slice(-2),
    MMMM: MONTHS[d.getMonth()], MMM: MONTHS[d.getMonth()].slice(0, 3), MM: p2(d.getMonth() + 1), M: d.getMonth() + 1,
    do: ordinal(d.getDate()), dd: p2(d.getDate()), d: d.getDate(),
    EEEE: DAYS[d.getDay()], EEE: DAYS[d.getDay()].slice(0, 3), EE: DAYS[d.getDay()].slice(0, 3), E: DAYS[d.getDay()].slice(0, 3),
  };
  return fmt.replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|do|dd|d|EEEE|EEE|EE|E/g, (t, lit) => (lit != null ? lit : String(map[t])));
}

// Today's journal page, made if it doesn't exist yet. Newer Logseq has an API for it; older versions get it by name.
export async function todayJournal(L) {
  const E = L.Editor;
  try { const p = await E.getTodayPage?.(); if (p) return p; } catch { /* not in this Logseq */ }
  try { const p = await E.createJournalPage?.(new Date()); if (p) return p; } catch { /* not in this Logseq */ }
  const cfg = await L.App.getUserConfigs().catch(() => ({}));
  const name = formatJournalDate(new Date(), cfg?.preferredDateFormat || "MMM do, yyyy");
  const page = (await E.getPage(name)) || (await E.createPage(name, {}, { journal: true, redirect: false, createFirstBlock: true }));
  if (!page) throw new Error("Couldn't open today's journal.");
  return page;
}
