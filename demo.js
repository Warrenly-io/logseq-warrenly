// A stand-in for Logseq's plugin API, used only when index.html is opened in a plain browser.
// It keeps pages and blocks in memory and prints them, so the picker and the inserted output can be
// checked without Logseq. Add ?db=1 to the URL to act like a database graph, ?db=0 for a file graph.

export function demoLogseq() {
  const isDb = new URLSearchParams(location.search).get("db") !== "0";
  let n = 0;
  const id = () => `b${++n}`;
  const blocks = new Map();   // uuid → { uuid, content, children: [uuid], parent, page, collapsed, tags, props }
  const pages = new Map();    // lower name → { uuid, name, props, tags, roots: [uuid] }
  const tags = new Map();     // lower name → { uuid, name }
  const files = new Map();    // plugin storage in the graph's assets folder

  function newPage(name) {
    const p = { uuid: id(), name, originalName: name, props: {}, tags: [], roots: [] };
    pages.set(name.toLowerCase(), p);
    return p;
  }
  function newBlock(page, content, parent = null) {
    const b = { uuid: id(), content, children: [], parent, page, collapsed: false, tags: [], props: {} };
    blocks.set(b.uuid, b);
    return b;
  }
  const pageOf = (x) => pages.get(String(x).toLowerCase()) || [...pages.values()].find((p) => p.uuid === x);
  const siblings = (b) => (b.parent ? blocks.get(b.parent).children : b.page.roots);
  const tree = (uuid) => {
    const b = blocks.get(uuid);
    return { uuid: b.uuid, content: b.content, preBlock: !!b.pre, children: b.children.map(tree) };
  };
  function addBatch(parent, page, items) {
    return items.map((it) => {
      const b = newBlock(page, it.content, parent?.uuid || null);
      (parent ? parent.children : page.roots).push(b.uuid);
      if (it.children?.length) addBatch(b, page, it.children);
      return b;
    });
  }

  const journal = newPage("Dec 10th, 2026");
  const start = newBlock(journal, "");
  journal.roots.push(start.uuid);

  const settings = { server: "demo", token: "demo", includeTranscript: true, useMyTags: false };

  const Editor = {
    registerSlashCommand() {}, exitEditingMode: async () => {}, editBlock: async () => {},
    getCurrentBlock: async () => ({ uuid: start.uuid }),
    getBlock: async (u) => (blocks.has(u) ? { ...blocks.get(u), page: { id: blocks.get(u).page.uuid } } : null),
    removeBlock: async (u) => {
      const b = blocks.get(u);
      if (!b) return;
      const list = siblings(b); list.splice(list.indexOf(u), 1);
      const drop = (x) => { blocks.get(x).children.forEach(drop); blocks.delete(x); };
      drop(u);
    },
    updateBlock: async (u, c) => { blocks.get(u).content = c; },
    insertBlock: async (u, c, opts = {}) => {
      const s = blocks.get(u);
      if (opts.sibling === false) {   // as the last child
        const b = newBlock(s.page, c, s.uuid); s.children.push(b.uuid); return { uuid: b.uuid };
      }
      const b = newBlock(s.page, c, s.parent);
      const list = siblings(s); list.splice(list.indexOf(u) + (opts.before ? 0 : 1), 0, b.uuid);
      return { uuid: b.uuid };
    },
    getCurrentPage: async () => journal,
    appendBlockInPage: async (p, c) => { const pg = pageOf(p), b = newBlock(pg, c); pg.roots.push(b.uuid); return { uuid: b.uuid }; },
    getPage: async (name) => pageOf(name) || null,
    createPage: async (name, props = {}) => {
      if (pageOf(name)) return null;
      const p = newPage(name);
      if (!isDb && Object.keys(props).length) {
        const pre = newBlock(p, Object.entries(props).map(([k, v]) => `${k}:: ${v}`).join("\n"));
        pre.pre = true; pre.props = { ...props }; p.roots.push(pre.uuid);
      } else if (isDb) {
        p.roots.push(newBlock(p, "").uuid);   // database pages start with one empty block
      }
      return p;
    },
    getPageProperties: async (x) => {
      const p = pageOf(x);
      if (!p) return null;
      const pre = blocks.get(p.roots[0]);
      return isDb ? p.props : pre?.pre ? pre.props : {};
    },
    getPageBlocksTree: async (x) => { const p = pageOf(x); return p ? p.roots.map(tree) : null; },
    upsertBlockProperty: async (u, k, v) => {
      const p = [...pages.values()].find((pg) => pg.uuid === u);
      if (p) { p.props[k] = v; return; }
      const b = blocks.get(u); b.props[k] = v;
      if (b.pre) b.content = Object.entries(b.props).map(([a, c]) => `${a}:: ${c}`).join("\n");
    },
    insertBatchBlock: async (u, items, opts = {}) => {
      const s = blocks.get(u);
      if (opts.sibling === false) return addBatch(s, s.page, items).map((b) => ({ uuid: b.uuid, content: b.content }));
      const made = addBatch(null, s.page, []);
      const list = siblings(s);
      let at = list.indexOf(u) + 1;
      for (const it of items) {
        const b = newBlock(s.page, it.content, s.parent);
        list.splice(at++, 0, b.uuid);
        if (it.children?.length) addBatch(b, s.page, it.children);
        made.push({ uuid: b.uuid, content: b.content });
      }
      return made;
    },
    setBlockCollapsed: async (u, f) => { blocks.get(u).collapsed = !!(f?.flag ?? f); },
    getTag: async (name) => tags.get(name.toLowerCase()) || null,
    createTag: async (name) => { const t = { uuid: id(), name }; tags.set(name.toLowerCase(), t); return t; },
    addBlockTag: async (u, tagUuid) => {
      const t = [...tags.values()].find((x) => x.uuid === tagUuid);
      const p = [...pages.values()].find((pg) => pg.uuid === u);
      const x = p || blocks.get(u);
      if (!x.tags.includes(t.name)) x.tags.push(t.name);   // like Logseq: tagging twice is a no-op
    },
  };

  function dump() {
    const out = [`Demo ${isDb ? "database" : "file"} graph`];
    const walk = (u, depth) => {
      const b = blocks.get(u);
      const pad = "  ".repeat(depth);
      const [first, ...rest] = String(b.content).split("\n");
      const tg = b.tags.length ? `   [tags: ${b.tags.join(", ")}]` : "";
      out.push(`${pad}- ${first}${tg}${b.collapsed ? "   [folded]" : ""}`);
      rest.forEach((l) => out.push(`${pad}  ${l}`));
      b.children.forEach((c) => walk(c, depth + 1));
    };
    for (const p of pages.values()) {
      out.push("", `=== ${p.name} ===`);
      if (isDb && Object.keys(p.props).length) Object.entries(p.props).forEach(([k, v]) => out.push(`  ${k}: ${v}`));
      if (p.tags.length) out.push(`  [page tags: ${p.tags.join(", ")}]`);
      p.roots.forEach((u) => walk(u, 0));
    }
    let pre = document.getElementById("demoOut");
    if (!pre) {
      pre = document.createElement("pre");
      pre.id = "demoOut";
      pre.style.cssText = "position:fixed;left:0;right:0;bottom:0;max-height:45vh;overflow:auto;margin:0;padding:12px;font:12px/1.4 ui-monospace,monospace;background:#14141F;color:#FFF4E6;z-index:5";
      document.body.append(pre);
    }
    pre.textContent = out.join("\n");
  }

  return {
    settings,
    useSettingsSchema() {}, setMainUIInlineStyle() {}, showMainUI() {}, onSettingsChanged() {},
    hideMainUI() { setTimeout(dump, 0); },
    updateSettings(s) { Object.assign(settings, s); },
    showSettingsUI() { alert("Plugin settings open here in Logseq."); },
    ready: (f) => Promise.resolve(f()),
    UI: { showMsg: (m) => console.log("[Warrenly demo]", m) },
    App: {
      checkCurrentIsDbGraph: async () => isDb,
      getUserConfigs: async () => ({ preferredThemeMode: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light" }),
      onThemeModeChanged() {}, registerCommandPalette() {}, onRouteChanged() {}, onCurrentGraphChanged() {},
      getCurrentGraph: async () => ({ name: "Demo graph" }),
      openExternalLink: async (url) => { console.log("[Warrenly demo] would open", url); },
    },
    Editor,
    DB: { onChanged() {} },
    Assets: {
      makeSandboxStorage: () => ({
        hasItem: async (k) => files.has(k),
        setItem: async (k, v) => { files.set(k, v); },
      }),
    },
    _files: files,
    _dump: dump,
    _reopen() { document.getElementById("demoOut")?.remove(); },
  };
}
