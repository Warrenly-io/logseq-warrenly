// Keeping video pages and Warrenly in step: two-way My Notes, /Warrenly refresh, and /Warrenly highlight.
import {
  cleanText, lines, stamp, duration, pageName, fileTag, transcriptBlocks, videoProps, setProps, addDbTags, myTagsOf,
  placeBlock, isPageFor, WARRENLY_TAG, NOTES_HEADING, HIGHLIGHTS_HEADING, TRANSCRIPT_HEADING,
} from "./insert.js";

const text = (b) => String(b?.content ?? b?.title ?? "");
const YT_ID = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/;

// ---------- which video is this page about? ----------

// The page's warrenly-id property, else a YouTube link in its properties or its first blocks.
export async function videoIdOfPage(L, page) {
  const E = L.Editor;
  const id = page.uuid || page.name;
  const props = (await E.getPageProperties(id).catch(() => null)) || {};
  for (const [k, v] of Object.entries(props)) {
    if (/warrenly-?id/i.test(k.replace(/[^\w-]/g, "")) && /^[\w-]{11}$/.test(String(v))) return String(v);
  }
  const m = JSON.stringify(props).match(YT_ID);
  if (m) return m[1];
  const tree = (await E.getPageBlocksTree(id).catch(() => null)) || [];
  for (const b of tree.slice(0, 3)) {
    const t = text(b).match(YT_ID);
    if (t) return t[1];
  }
  return null;
}

// The video page for a video, if the graph has one (same naming as Embed + page).
async function findVideoPage(L, videoId, title) {
  const E = L.Editor;
  const base = pageName(title || videoId);
  for (const name of [base, `${base} (${videoId})`.slice(0, 140)]) {
    const page = await E.getPage(name).catch(() => null);
    if (page && (await isPageFor(E, page, videoId))) return page;
  }
  return null;
}

const section = (tree, heading) => (tree || []).find((b) => text(b).trim().startsWith(heading));

// ---------- My Notes, both ways ----------
// Each video page remembers (per graph, on this computer) what its notes said on both sides at the last sync.
// Changed only in Logseq → sent to Warrenly. Changed only in Warrenly → written into Logseq.
// Changed in both → Warrenly's wins, as with the Raindrop sync, and Logseq's version is kept in a folded block.

const baseKey = (graph, videoId) => `warrenly.notes.${graph}.${videoId}`;
const readBase = (graph, videoId) => { try { return JSON.parse(localStorage.getItem(baseKey(graph, videoId))); } catch { return null; } };
const writeBase = (graph, videoId, b) => localStorage.setItem(baseKey(graph, videoId), JSON.stringify(b));

// The notes section as plain text: one line per block, nested blocks indented, page refs as their titles.
async function notesText(L, sec) {
  const E = L.Editor;
  const out = [];
  const walk = async (b, depth) => {
    let t = text(b).split("\n").filter((l) => !/^\s*[\w-]+:: /.test(l)).join("\n").trim();   // drop id::, collapsed::
    for (const m of [...t.matchAll(/\[\[([0-9a-f]{8}-[0-9a-f-]{27})\]\]/g)]) {   // database graphs keep refs as [[uuid]]
      const p = await E.getPage(m[1]).catch(() => null) || await E.getBlock(m[1]).catch(() => null);
      const name = p?.originalName || p?.title || p?.name;
      if (name) t = t.replace(m[0], `[[${name}]]`);
    }
    if (t) out.push("  ".repeat(depth) + t.replace(/\n/g, `\n${"  ".repeat(depth)}`));
    for (const c of b.children || []) await walk(c, depth + 1);
  };
  for (const c of sec?.children || []) await walk(c, 0);
  return out.join("\n");
}

async function pageTree(L, page) {
  return (await L.Editor.getPageBlocksTree(page.uuid || page.name).catch(() => null)) || [];
}

// The notes section, made if missing (before Highlights / Pinned comment / Transcript, else at the end).
async function ensureNotesSection(L, page) {
  const E = L.Editor;
  const tree = await pageTree(L, page);
  const have = section(tree, NOTES_HEADING);
  if (have) return have;
  const next = tree.find((b) => /^\*\*(Highlights|Pinned comment|Transcript)\*\*/.test(text(b).trim()));
  const b = next ? await E.insertBlock(next.uuid, NOTES_HEADING, { before: true, sibling: true })
    : await E.appendBlockInPage(page.uuid || page.name, NOTES_HEADING);
  return { ...b, children: [] };
}

async function writeNotes(L, page, raw, keepLogseq) {
  const E = L.Editor;
  const sec = await ensureNotesSection(L, page);
  for (const c of sec.children || []) await E.removeBlock(c.uuid);
  const blocks = lines(raw, { keepTasks: true }).map((content) => ({ content }));
  if (keepLogseq) {
    blocks.push({ content: "Kept from Logseq (these notes changed in Logseq and in Warrenly; Warrenly's are above)",
                  children: lines(keepLogseq, { keepTasks: true }).map((content) => ({ content })) });
  }
  if (blocks.length) await E.insertBatchBlock(sec.uuid, blocks, { sibling: false });
  if (keepLogseq) {
    const kept = section((await pageTree(L, page)).find((b) => b.uuid === sec.uuid)?.children, "Kept from Logseq");
    if (kept) await E.setBlockCollapsed(kept.uuid, true);
  }
  const after = section(await pageTree(L, page), NOTES_HEADING);
  return notesText(L, after);
}

/**
 * Sync one video page's notes. `v` (the Warrenly record) is fetched only when needed, unless given.
 * Returns "pulled" | "pushed" | "both" | "same".
 */
export async function syncNotes(L, api, page, videoId, { graph, v = null, force = false } = {}) {
  const tree = await pageTree(L, page);
  const sec = section(tree, NOTES_HEADING);
  const base = readBase(graph, videoId);
  // No notes section (deleted, or an old page): never read that as "notes erased". Only a pull can happen.
  if (!sec && !force) return "same";
  const logseq = sec ? await notesText(L, sec) : (base?.l ?? "");
  if (!force && base && logseq === base.l) {
    // Logseq unchanged: only a pull can be needed, and only when asked (refresh, opening the page).
    if (!v) return "same";
  }
  v = v || await api.video(videoId);
  const warrenly = String(v.notes || "").trim();
  if (!sec) {
    // The section is gone (deleted, or an old page): bring it back with Warrenly's notes, if there are any.
    if (!warrenly) return "same";
    const l = await writeNotes(L, page, warrenly);
    writeBase(graph, videoId, { l, w: warrenly });
    return "pulled";
  }
  if (!base) {
    // Never synced (a page made before syncing existed): match them up without losing either side.
    if (logseq === lines(warrenly, { keepTasks: true }).join("\n")) { writeBase(graph, videoId, { l: logseq, w: warrenly }); return "same"; }
    if (!logseq) { const l = await writeNotes(L, page, warrenly); writeBase(graph, videoId, { l, w: warrenly }); return "pulled"; }
    if (!warrenly) { const r = await api.saveNotes(videoId, logseq, v); writeBase(graph, videoId, { l: logseq, w: r.text ?? logseq }); return "pushed"; }
    const l = await writeNotes(L, page, warrenly, logseq);
    writeBase(graph, videoId, { l, w: warrenly });
    return "both";
  }
  const lChanged = logseq !== base.l, wChanged = warrenly !== base.w;
  if (!lChanged && !wChanged) return "same";
  if (lChanged && !wChanged) {
    const r = await api.saveNotes(videoId, logseq, v);
    writeBase(graph, videoId, { l: logseq, w: r.text ?? logseq.trim() });
    return "pushed";
  }
  const l = await writeNotes(L, page, warrenly, lChanged ? logseq : null);
  writeBase(graph, videoId, { l, w: warrenly });
  return lChanged ? "both" : "pulled";
}

// Called right after Embed + page makes a page: both sides start out the same.
export async function markNotesSynced(L, page, v, graph) {
  const sec = section(await pageTree(L, page), NOTES_HEADING);
  writeBase(graph, v.videoId, { l: await notesText(L, sec), w: String(v.notes || "").trim() });
}

// ---------- /Warrenly refresh ----------

export async function refreshPage(L, api, page, { graph, useMyTags, includeTranscript }) {
  const E = L.Editor;
  const videoId = await videoIdOfPage(L, page);
  if (!videoId) throw new Error("This page isn't a Warrenly video page. Run /Warrenly refresh on a page made by Embed + page.");
  const isDb = !!(await L.App.checkCurrentIsDbGraph?.());
  const v = await api.video(videoId);
  const done = [];

  // Properties and tags.
  const props = videoProps(v, { useMyTags, isDb });
  if (isDb) {
    await setProps(E, page.uuid, props);
    await addDbTags(E, page.uuid, [WARRENLY_TAG, ...(useMyTags ? myTagsOf(v) : [])]);
  } else {
    const first = (await pageTree(L, page))[0];
    if (first?.preBlock || first?.["pre-block?"]) await setProps(E, first.uuid, props);
  }
  done.push("details and tags");

  // Notes.
  const notes = await syncNotes(L, api, page, videoId, { graph, v, force: true });
  if (notes !== "same") done.push({ pulled: "notes from Warrenly", pushed: "your notes to Warrenly", both: "notes (both had changed: Warrenly's kept on top, yours folded below)" }[notes]);

  // New highlights, added under Highlights (made if missing). Ones already on the page stay as they are.
  const tree = await pageTree(L, page);
  let hsec = section(tree, HIGHLIGHTS_HEADING);
  const have = new Set((hsec?.children || []).map((b) => text(b).replace(/\{\{youtube-timestamp \d+\}\}\s*/, "").trim()));
  const fresh = (v.highlights || []).filter((h) => !have.has(cleanText(h.text)));
  if (fresh.length) {
    if (!hsec) {
      const after = section(tree, NOTES_HEADING);
      hsec = after ? await E.insertBlock(after.uuid, HIGHLIGHTS_HEADING, { sibling: true })
        : await E.appendBlockInPage(page.uuid || page.name, HIGHLIGHTS_HEADING);
    }
    await E.insertBatchBlock(hsec.uuid, fresh.map((h) => ({
      content: `${stamp(h.start)}${cleanText(h.text)}`,
      children: lines(h.note, { keepTasks: true }).map((content) => ({ content })),
    })), { sibling: false });
    done.push(`${fresh.length} new highlight${fresh.length === 1 ? "" : "s"}`);
  }

  // A transcript that arrived after the page was made.
  if (includeTranscript && v.transcript && !section(await pageTree(L, page), TRANSCRIPT_HEADING)) {
    const t = transcriptBlocks(v.transcript);
    if (t.length) {
      const b = await E.appendBlockInPage(page.uuid || page.name, TRANSCRIPT_HEADING);
      await E.insertBatchBlock(b.uuid, t, { sibling: false });
      await E.setBlockCollapsed(b.uuid, true);
      done.push("the transcript");
    }
  }
  return `Refreshed from Warrenly: ${done.join(", ")}.`;
}

// ---------- /Warrenly highlight ----------
// A quote block, the source under it (with a timestamp), and your note on the highlight if it has one.

export async function insertHighlight(L, h, { target }) {
  const E = L.Editor;
  const isDb = !!(await L.App.checkCurrentIsDbGraph?.());
  const block = target ? await E.getBlock(target).catch(() => null) : null;
  const here = block?.page?.id ? await E.getPage(block.page.id).catch(() => null) : await E.getCurrentPage().catch(() => null);
  // On the video's own page, the page's player can jump to the moment; anywhere else, the link opens YouTube there.
  const onItsPage = !!(here && (await videoIdOfPage(L, here)) === h.videoId);
  const vpage = onItsPage ? null : await findVideoPage(L, h.videoId, h.title);
  const secs = h.start != null ? Math.floor(h.start) : null;
  const time = secs == null ? ""
    : onItsPage ? stamp(secs)
    : `[▶ ${duration(secs)}](https://www.youtube.com/watch?v=${encodeURIComponent(h.videoId)}&t=${secs}s) `;
  const name = vpage?.originalName || vpage?.title || vpage?.name;
  const source = name ? `[[${name}]]` : cleanText(h.title) || h.videoId;
  const by = h.channel ? ` · ${cleanText(h.channel)}` : "";

  const quote = `> ${cleanText(h.text).replace(/\n+/g, " ")}${isDb ? "" : ` ${fileTag(WARRENLY_TAG)}`}`;
  const uuid = await placeBlock(E, target, quote);
  const kids = [{ content: `${time}${source}${by}` }, ...lines(h.note, { keepTasks: true }).map((content) => ({ content }))];
  await E.insertBatchBlock(uuid, kids, { sibling: false });
  const failed = isDb ? await addDbTags(E, uuid, [WARRENLY_TAG]) : [];
  return `Quoted a highlight from "${cleanText(h.title) || h.videoId}".${failed.length ? " Couldn't add the #Warrenly tag." : ""}`;
}
