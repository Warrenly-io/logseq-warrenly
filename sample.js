// Made-up videos for demo mode (opening index.html in a browser, outside Logseq). Never used inside Logseq.
const day = (n) => new Date(Date.now() - n * 864e5).toISOString();

export const SAMPLE_VIDEOS = [
  {
    videoId: "demoVid0001", url: "https://www.youtube.com/watch?v=demoVid0001",
    title: "How Sourdough Starters Work: The Microbiology of Bread #baking", channel: "Kitchen Science Lab",
    isShort: false, durationSeconds: 1394, publishedAt: day(400), lastWatchedAt: day(0), firstWatchedAt: day(3),
    viewCount: 2, totalWatchedSeconds: 1800, liked: true, status: "active",
    tags: ["sourdough", "bread", "fermentation", "baking science"], myTags: ["cooking", "to try"],
    description: "Why does a starter rise? We look at the yeast and bacteria inside.\n\n0:00 Intro\n2:15 Yeast vs bacteria\n9:40 Feeding schedules\n18:02 Troubleshooting\n\n#sourdough #baking\n- Recipe: see pinned comment",
    chapters: [{ start: 0, title: "Intro" }, { start: 135, title: "Yeast vs bacteria" }, { start: 580, title: "Feeding schedules" }, { start: 1082, title: "Troubleshooting" }],
    notes: "Try the 1:1:1 feed on Saturday.\nTODO buy rye flour",
    highlights: [{ id: 1, text: "Lactic acid bacteria outnumber the yeast about a hundred to one.", note: "surprising", start: 301 }],
    pinnedComment: { author: "Kitchen Science Lab", text: "Recipe: 100g flour, 100g water, 20g starter.", likes: 120 },
    hasTranscript: true, transcript: "[0:00] Welcome back to the lab.\n[0:04] Today we're talking about sourdough starters.\n[2:15] There are two kinds of life in here: yeast and bacteria.\n[5:01] Lactic acid bacteria outnumber the yeast about a hundred to one.",
  },
  {
    videoId: "demoVid0002", url: "https://www.youtube.com/watch?v=demoVid0002",
    title: "A Beginner's Guide to Outliner Note-Taking", channel: "Quiet Productivity",
    isShort: false, durationSeconds: 742, publishedAt: day(90), lastWatchedAt: day(1), firstWatchedAt: day(1),
    viewCount: 1, totalWatchedSeconds: 700, liked: false, status: "active",
    tags: ["note taking", "pkm", "outliner"], myTags: ["pkm"],
    description: "Blocks, links and daily notes, explained from zero.", chapters: [], notes: "", highlights: [],
    pinnedComment: null, transcript: null,
  },
  {
    videoId: "demoVid0003", url: "https://www.youtube.com/watch?v=demoVid0003",
    title: "60-second knife sharpening", channel: "Edge Craft",
    isShort: true, durationSeconds: 58, publishedAt: day(30), lastWatchedAt: day(2), firstWatchedAt: day(2),
    viewCount: 3, totalWatchedSeconds: 170, liked: true, status: "active",
    tags: ["knives", "sharpening"], myTags: [], description: "", chapters: [], notes: "", highlights: [],
    pinnedComment: null, noCaptions: true, transcript: "",
  },
  {
    videoId: "demoVid0004", url: "https://www.youtube.com/watch?v=demoVid0004",
    title: "Machine Learning Without the Math: Decision Trees", channel: "Plain Data",
    isShort: false, durationSeconds: 2210, publishedAt: day(800), lastWatchedAt: day(6), firstWatchedAt: day(20),
    viewCount: 4, totalWatchedSeconds: 5000, liked: false, status: "active",
    tags: ["machine learning", "decision trees", "data science"], myTags: ["machine learning", "work"],
    description: "Trees, splits and why they overfit.", chapters: [], notes: "Good intro for the team.",
    highlights: [{ id: 2, text: "A tree that fits every training point has memorised the noise.", note: "", start: 1234 }],
    pinnedComment: null, hasTranscript: true, transcript: "[0:00] Let's grow a tree.",
  },
];

export const SAMPLE_TAGS = [
  { tag: "cooking", count: 12 }, { tag: "machine learning", count: 8 }, { tag: "pkm", count: 5 },
  { tag: "to try", count: 3 }, { tag: "work", count: 2 },
];

export const SAMPLE_FILTERS = [
  { id: 1, name: "Cooking, no shorts", params: { tag: "cooking", shorts: "exclude" } },
  { id: 2, name: "Liked", params: { status: "liked" } },
];
