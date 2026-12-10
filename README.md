# Warrenly for Logseq

Type `/Warrenly` in any block to search your Warrenly library and insert a video.
Works in Logseq 2.x, in both database graphs and Markdown-file graphs.

## Install
Until it's in Logseq's marketplace:
1. Download the latest `logseq-warrenly-v….zip` from [Releases](https://github.com/Warrenly-io/logseq-warrenly/releases) and unzip it.
2. In Logseq: **Settings → Advanced → Developer mode** on.
3. **Plugins** (`t p`) → **Load unpacked plugin** → pick the unzipped `logseq-warrenly` folder.
4. Type `/Warrenly` and click **Connect to Warrenly**. Your browser opens Warrenly (sign in if asked):
   check the code matches the one Logseq shows, and click **Connect Logseq**. The plugin finishes by itself.
   - Not using app.warrenly.io? Set **Warrenly server** in the plugin's settings first.
   - Or connect by hand: paste a token from Warrenly → account menu → **Extension (connect by hand)** into the plugin's **Token** setting.

The plugin loads Logseq's plugin library from jsDelivr, so Logseq needs internet access (it needs it for Warrenly anyway).
The token is kept in Logseq's plugin settings file on this computer (`~/.logseq/settings/logseq-warrenly.json`).
Disconnect from Warrenly → account menu → **Logseq plugin**.

## Use
- Type `/Warrenly` (or run **Warrenly: insert a video** from the command palette).
- Search, filter, or pick a saved filter. Same search rules and filters as the Warrenly app.
- **↑ ↓** to move, **Enter** = Embed, **Shift+Enter** = Embed + page, **Esc** closes.
- Paste a YouTube link into the search box to jump straight to that video (your filters are ignored for a link).
  A video that isn't in your Warrenly library can still be embedded, with YouTube's title.

| Button | What it inserts |
|---|---|
| **Embed** | `Title · Channel` and the playable video. |
| **Embed + page** | A page for the video (properties, description, chapters, your notes, highlights, pinned comment, transcript folded at the end) and, where you typed `/Warrenly`, a link to it plus the video. |

With Embed + page, the block where you typed `/Warrenly` shows the page link and a thumbnail (setting: Thumbnail, Video player or Nothing).
Thumbnail is the default because Logseq tracks one YouTube player per video: a second player of the same video, which shows up in the page's Linked References, takes over the page's clickable timestamps.

**Save thumbnails into the graph** (off by default) downloads each thumbnail to the graph's `assets/storages/logseq-warrenly/` folder, through Logseq's plugin storage, so it shows offline. If a download fails, the thumbnail links to YouTube's copy instead.

Picking a video that already has a page updates that page's properties and tags and leaves the rest of the page as it is, so anything you wrote there is kept.

### More commands
- `/Warrenly highlight`: search your highlights and insert one as a quote, tagged #Warrenly. Under it: where it's from with a
  timestamp, and your note. On the video's own page the timestamp plays the page's video; anywhere else it opens YouTube at that moment.
- `/Warrenly refresh`: on a video page, pulls in Warrenly's latest details, tags, notes, new highlights and a transcript that wasn't there yet.
  Highlights already on the page, and anything you wrote, stay as they are.

### My notes, both ways
Video pages have a **My notes** section. Notes you write under it go to Warrenly's My Notes a few seconds after you stop typing,
and notes changed in Warrenly come in when you open the page (or run `/Warrenly refresh`).
If the notes changed in both places since the last sync, Warrenly's are kept (as with the Raindrop sync) and yours are saved
in a folded "Kept from Logseq" block under them, so nothing is lost. Turn it off with the **Sync My notes both ways** setting.
Deleting the My notes heading never erases notes in Warrenly.

### Sent from Warrenly
In the Warrenly app or the extension, **Share → Send to Logseq** asks **Embed** or **Embed + page**, the same as the picker.
The plugin adds the video to the end of today's journal: right away if Logseq is open, otherwise next time it opens
(sends older than 7 days are dropped). The plugin keeps one request open to Warrenly while Logseq runs, so this takes no polling.

### Tags
- **#Warrenly**: everything the plugin adds is tagged #Warrenly (blocks, video pages, quotes), and so is the first block of
  **Copy for Logseq** in the app and the extension, so all of it is in one place.
- **YouTube tags**: always plain text with commas, no `#`.
- **Use My Tags on**: your Warrenly tags become real Logseq tags.
- **Use My Tags off**: they're still added, as plain text without `#`.

Hashtags in titles, descriptions and transcripts lose their `#` (the words stay), so pasting a video never creates tags you didn't ask for.

## Try it without Logseq
Serve this folder and open `index.html` in a browser. It runs on sample videos and prints what would be written.
Add `?db=0` to act like a Markdown-file graph, `?db=1` for a database graph.

```bash
python3 -m http.server 8765 --directory .
```

## Files
- `main.js`: the picker and the `/Warrenly` commands
- `sync.js`: two-way notes, `/Warrenly refresh` and `/Warrenly highlight`
- `insert.js`: what gets written into Logseq
- `api.js`: Warrenly API calls (Bearer token)
- `demo.js`, `sample.js`: the browser-only demo
