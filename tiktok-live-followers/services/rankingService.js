const axios = require("axios");
const Ranking = require("../models/Ranking");

// In-memory cache for rankings
let rankingCache = {
    loaded: false,
    rankings: { asia: null, world: null, kazakhstan: null },
    lastUpdated: null,
    // extended live metadata (extra fields are additive — old frontend ignores them)
    meta: null,
};

// Get cache TTL from env (default 60 minutes so rankings stay "live";
// set RANKINGS_CACHE_MINUTES=360 for the old 6h behaviour)
const RANKINGS_CACHE_TTL = parseInt(process.env.RANKINGS_CACHE_MINUTES || "60", 10) * 60 * 1000;

/**
 * Fetch TikTok rankings from a REAL, FREE provider: Wikipedia.
 * Provider: English Wikipedia article "List of most-followed TikTok accounts"
 * (top-50 table, updated continuously, "as of" date included).
 * Gives actual WORLD / ASIA / KAZAKHSTAN rank of @omari.to.
 * Returns null when fetch fails — callers fall back to last verified DB value.
 */
async function fetchRankingsFromProvider() {
    const WIKI_API =
        "https://en.wikipedia.org/w/api.php?action=parse&page=List_of_most-followed_TikTok_accounts&prop=wikitext&format=json&formatversion=2";

    // Wikipedia BLOCKS browser-style User-Agents from servers (403).
    // It requires a descriptive UA: Name/Version (site; contact)
    const WIKI_UA =
        "OmaritoWebsite/1.0 (https://omari.to; contact: omarito@qstar.kz)";

    try {
        const res = await axios.get(WIKI_API, {
            timeout: 15000,
            headers: {
                "User-Agent": WIKI_UA,
                "Api-User-Agent": WIKI_UA,
                Accept: "application/json",
            },
        });

        const wt = String((res.data && res.data.parse && res.data.parse.wikitext) || "");
        if (!wt) return null;

        const list = parseWikitext(wt);
        const me = list.find((r) => r.handle === "omari.to");
        if (!me) {
            console.log("[rankings] omari.to not found in Wikipedia top-50");
            return null;
        }

        // "As of" date from the page intro ({{As of|2026|10|23}}), fallback today
        const asOfMatch = wt.match(/\{\{As of\|(\d{4})\|(\d{2})\|(\d{2})/);
        const asOf = asOfMatch
            ? `${asOfMatch[1]}-${asOfMatch[2]}-${asOfMatch[3]}`
            : new Date().toISOString().slice(0, 10);

        const result = computeRanks(list, asOf);
        console.log(
            `[rankings] LIVE Wikipedia rankings: world=#${result.world} asia=#${result.asia} kazakhstan=#${result.kazakhstan} (as of ${asOf})`
        );
        return result;
    } catch (e) {
        console.error("[rankings] Wikipedia provider failed:", e.message);
        return null;
    }
}

/* ------------------------------------------------------------------ */
/* Wikipedia wikitext parsing helpers                                  */
/* ------------------------------------------------------------------ */

// Asian countries that appear in the Wikipedia top-50 table (Flag templates)
const ASIA_COUNTRIES = new Set([
    "China", "India", "Japan", "South Korea", "Philippines", "Indonesia", "Thailand",
    "Vietnam", "Malaysia", "Singapore", "Pakistan", "Bangladesh", "Kazakhstan",
    "Uzbekistan", "Azerbaijan", "Georgia", "Armenia", "Turkey", "Iran", "Iraq",
    "Saudi Arabia", "United Arab Emirates", "Israel", "Lebanon", "Jordan", "Kuwait",
    "Qatar", "Nepal", "Sri Lanka", "Myanmar", "Cambodia", "Mongolia", "Kyrgyzstan",
    "Tajikistan", "Turkmenistan", "Bhutan", "Maldives", "Afghanistan", "Taiwan", "Hong Kong",
]);

/**
 * Parse the wikitext of the top-50 table into rows:
 * [{ rank, handle, followers(millions), country }]
 */
function parseWikitext(wikitext) {
    // strip HTML comments and refs so they can't confuse cell parsing
    let wt = wikitext
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<ref[^>]*\/>/g, "")
        .replace(/<ref[\s\S]*?<\/ref>/g, "");

    const rows = [];
    // table rows are separated by |-
    for (const chunk of wt.split("|-").slice(1)) {
        const cells = [];
        for (const line of chunk.split("\n")) {
            const t = line.trim();
            if (!t.startsWith("|")) continue;
            for (const part of t.slice(1).split("||")) cells.push(part.trim());
        }
        const clean = cells.map((c) =>
            c
                .replace(/^style="[^"]*"\s*\|\s*/, "")
                .replace(/^class="[^"]*"\s*\|\s*/, "")
                .trim()
        );
        if (clean.length < 5) continue;

        // first cell must link the account: [https://www.tiktok.com/@handle ...]
        const hm = clean[0].match(/tiktok\.com\/@([A-Za-z0-9._]+)/);
        if (!hm) continue;
        const handle = hm[1].toLowerCase();

        // followers number = first plain number cell after the name cell
        let followers = null;
        for (const c of clean.slice(2, 6)) {
            if (/^\d+(?:\.\d+)?$/.test(c)) {
                followers = parseFloat(c);
                break;
            }
        }
        if (followers === null) continue;

        // country = first {{Flagicon|X}} / {{Flag|X}} in the row
        const flags = [...chunk.matchAll(/\{\{Flag(?:icon)?\|([^}|]+)/g)].map((m) => m[1].trim());
        rows.push({ rank: rows.length + 1, handle, followers, country: flags[0] || "?" });
    }
    return rows;
}

/**
 * Compute @omari.to ranks (world / asia / kazakhstan) + context data
 */
function computeRanks(list, asOf) {
    const me = list.find((r) => r.handle === "omari.to");
    const idx = list.indexOf(me);
    const asia = list.filter((r) => ASIA_COUNTRIES.has(r.country));
    const kz = list.filter((r) => r.country === "Kazakhstan");

    return {
        world: me ? me.rank : null,
        asia: me ? asia.findIndex((r) => r.handle === "omari.to") + 1 || null : null,
        kazakhstan: me ? kz.findIndex((r) => r.handle === "omari.to") + 1 || null : null,
        totalListed: list.length,
        followersListed: me ? me.followers : null,
        asOf,
        neighbors: {
            above: idx > 0 ? list[idx - 1] : null,
            below: idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null,
        },
        kazakhstanAccounts: kz,
        source: "provider",
        fetchedAt: new Date().toISOString(),
    };
}

/**
 * Load rankings from MongoDB
 */
async function loadRankingsFromDB() {
    try {
        const docs = await Ranking.find({
            platform: { $in: ["tiktok_asia", "tiktok_world", "tiktok_kazakhstan"] },
        }).lean();

        const map = {};
        docs.forEach((d) => {
            map[d.platform] = d;
        });

        const asia = map["tiktok_asia"] ? map["tiktok_asia"].rank : null;
        const world = map["tiktok_world"] ? map["tiktok_world"].rank : null;
        const kazakhstan = map["tiktok_kazakhstan"] ? map["tiktok_kazakhstan"].rank : null;

        // Load if we have valid data from a real provider OR manually verified admin entry
        const hasRealData =
            (asia !== null && (map["tiktok_asia"]?.source === "provider" || map["tiktok_asia"]?.source === "admin")) ||
            (world !== null && (map["tiktok_world"]?.source === "provider" || map["tiktok_world"]?.source === "admin")) ||
            (kazakhstan !== null && (map["tiktok_kazakhstan"]?.source === "provider" || map["tiktok_kazakhstan"]?.source === "admin"));

        if (hasRealData) {
            rankingCache = {
                loaded: true,
                rankings: { asia, world, kazakhstan },
                lastUpdated: new Date(),
                meta: { source: "db" },
            };
            console.log("[rankings] Loaded verified data from DB:", rankingCache.rankings);
        } else {
            console.log("[rankings] No verified data in DB");
            rankingCache.loaded = false;
        }
        return rankingCache;
    } catch (err) {
        console.error("[rankings] DB read failed:", err.message);
        return rankingCache;
    }
}

/**
 * Get current rankings (with cache)
 * Tries the live Wikipedia provider first. If it fails, uses the last
 * provider/admin value cached in MongoDB. Never returns invented data.
 */
async function getRankings() {
    // Try to fetch fresh rankings from real provider
    const freshRankings = await fetchRankingsFromProvider();

    if (freshRankings && (freshRankings.asia || freshRankings.world || freshRankings.kazakhstan)) {
        // Update DB with fresh rankings from real provider
        for (const [platform, rank] of Object.entries(freshRankings)) {
            if (!["asia", "world", "kazakhstan"].includes(platform)) continue; // skip meta keys
            if (rank) {
                const platformMap = {
                    asia: "tiktok_asia",
                    world: "tiktok_world",
                    kazakhstan: "tiktok_kazakhstan",
                };
                try {
                    await Ranking.findOneAndUpdate(
                        { platform: platformMap[platform] },
                        {
                            platform: platformMap[platform],
                            rank,
                            lastUpdated: new Date(),
                            source: "provider",
                            metadata: {
                                followerCount: freshRankings.followersListed
                                    ? Math.round(freshRankings.followersListed * 1000000)
                                    : undefined,
                                notes: `Wikipedia top-${freshRankings.totalListed} as of ${freshRankings.asOf}`,
                            },
                        },
                        { upsert: true }
                    );
                } catch (err) {
                    console.error("[rankings] DB update error:", err.message);
                }
            }

            rankingCache = {
                loaded: true,
                rankings: {
                    asia: freshRankings.asia,
                    world: freshRankings.world,
                    kazakhstan: freshRankings.kazakhstan,
                },
                lastUpdated: new Date(),
                meta: freshRankings,
            };
            console.log("[rankings] Updated from real provider:", rankingCache.rankings);
        }
    } else {
        // No provider result — load last verified value from DB
        await loadRankingsFromDB();
    }

    // If no valid data from real provider, return null (frontend shows "Updating...")
    if (
        !rankingCache.loaded ||
        (rankingCache.rankings.asia === null &&
            rankingCache.rankings.world === null &&
            rankingCache.rankings.kazakhstan === null)
    ) {
        return {
            success: false,
            rankings: { asia: null, world: null, kazakhstan: null },
            lastUpdated: null,
            message: "No ranking data available right now — provider unreachable and no verified value in DB.",
        };
    }

    return {
        success: true,
        rankings: rankingCache.rankings,
        lastUpdated: rankingCache.lastUpdated,
        // ---- additive live metadata (safe for old frontend) ----
        source: (rankingCache.meta && rankingCache.meta.source) || "db",
        totalListed: (rankingCache.meta && rankingCache.meta.totalListed) || null,
        asOf: (rankingCache.meta && rankingCache.meta.asOf) || null,
        neighbors: (rankingCache.meta && rankingCache.meta.neighbors) || null,
        kazakhstanAccounts: (rankingCache.meta && rankingCache.meta.kazakhstanAccounts) || [],
        followersListed: (rankingCache.meta && rankingCache.meta.followersListed) || null,
    };
}

/**
 * Manually update a ranking (admin endpoint)
 */
async function updateRanking(platform, rank) {
    const validPlatforms = ["tiktok_asia", "tiktok_world", "tiktok_kazakhstan"];
    if (!validPlatforms.includes(platform)) {
        throw new Error("Invalid platform");
    }
    if (!rank || isNaN(Number(rank)) || Number(rank) < 1) {
        throw new Error("rank must be a positive number");
    }

    const updated = await Ranking.findOneAndUpdate(
        { platform },
        { platform, rank: Number(rank), lastUpdated: new Date(), source: "admin" },
        { upsert: true, returnDocument: "after" }
    );

    // Invalidate cache
    rankingCache.loaded = false;
    rankingCache.lastUpdated = null;
    rankingCache.meta = null;

    return { success: true, platform, rank: Number(rank), updated };
}

module.exports = {
    fetchRankingsFromProvider,
    loadRankingsFromDB,
    getRankings,
    updateRanking,
    rankingCache,
};