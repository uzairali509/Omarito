const axios = require("axios");
const fs = require("fs");
const path = require("path");

/**
 * LIVE TikTok stats service for @omari.to (followers / likes / following / videos)
 * ---------------------------------------------------------------------------------
 * NO DUMMY DATA POLICY — sources in strict order:
 *   Source 1: LIVE scrape of tiktok.com/@omari.to page JSON
 *   Source 2: LIVE mirror API (tikwm.com) — free, no token needed
 *   Source 3: accountStatsCache.json (the same cache file the old Apify cron
 *             writes) — so we never invent numbers, worst case we show the
 *             last REAL value and say so via source field.
 *
 * The in-memory cache is short (60s) so the frontend counters feel live.
 * Every successful live fetch is also written back to accountStatsCache.json
 * (write-through), which keeps the old cron/Apify flow compatible.
 */

const HANDLE = "omari.to";
const PROFILE_URL = `https://www.tiktok.com/@${HANDLE}`;
const MIRROR_URL = `https://tikwm.com/api/user/posts?unique_id=${HANDLE}&count=1`;

const BROWSER_UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// Same cache file that scripts/refreshAccountStats.js and socialRoutes use
const ACCOUNT_STATS_CACHE_FILE = path.join(__dirname, "..", "accountStatsCache.json");

// How long an in-memory value is trusted before re-fetching (60s = live feel,
// still polite to TikTok/mirror)
const LIVE_TTL_MS = parseInt(process.env.LIVE_STATS_TTL_SECONDS || "60", 10) * 1000;

// ---------------- in-memory cache ----------------
let memoryCache = {
    at: 0,
    data: null,
};

function readCacheFile() {
    try {
        if (fs.existsSync(ACCOUNT_STATS_CACHE_FILE)) {
            return JSON.parse(fs.readFileSync(ACCOUNT_STATS_CACHE_FILE, "utf8"));
        }
    } catch (e) {
        console.error("[live-stats] Failed to read cache file:", e.message);
    }
    return null;
}

function writeCacheFile(data) {
    try {
        fs.writeFileSync(
            ACCOUNT_STATS_CACHE_FILE,
            JSON.stringify(
                {
                    followers: data.followers,
                    likes: data.likes,
                    views: data.views || 0,
                    updatedAt: Date.now(),
                    source: data.source,
                },
                null,
                2
            )
        );
    } catch (e) {
        console.error("[live-stats] Failed to write cache file:", e.message);
    }
}

/* ---------------- Source 1: live TikTok page scrape ---------------- */

async function fromTikTokDirect() {
    try {
        const res = await axios.get(PROFILE_URL, {
            timeout: 12000,
            headers: {
                "User-Agent": BROWSER_UA,
                "Accept-Language": "en-US,en;q=0.9",
                Referer: "https://www.tiktok.com/",
                Accept: "text/html,application/xhtml+xml",
            },
            // TikTok sometimes answers redirects oddly — follow them
            maxRedirects: 5,
        });

        const html = String(res.data || "");
        const m = html.match(
            /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">(.*?)<\/script>/
        );
        if (!m) return null;

        const data = JSON.parse(m[1]);
        const scope = (data && data.__DEFAULT_SCOPE__) || {};
        const info =
            (scope["webapp.user-detail"] && scope["webapp.user-detail"].userInfo) ||
            (scope["webapp.user-page"] && scope["webapp.user-page"].userInfo) ||
            null;

        const u = info && info.user;
        const s = info && info.stats;
        if (!u || !u.uniqueId) return null;

        // Allowlist guard — only the official account may ever be served
        if (String(u.uniqueId).toLowerCase() !== HANDLE) return null;

        return {
            followers: s && s.followerCount ? s.followerCount : 0,
            likes: s && s.heartCount ? s.heartCount : 0,
            following: s && s.followingCount ? s.followingCount : 0,
            videos: s && s.videoCount ? s.videoCount : 0,
            avatar: u.avatarLarger || u.avatarMedium || u.avatarThumb || null,
            nickname: u.nickname || HANDLE,
            verified: Boolean(u.verified),
            signature: u.signature || "",
            source: "live-tiktok",
            live: true,
        };
    } catch (e) {
        console.log("[live-stats] Direct TikTok scrape failed:", e.message);
        return null;
    }
}

/* ---------------- Source 2: mirror API (tikwm) ---------------- */

async function fromMirror() {
    try {
        const res = await axios.get(MIRROR_URL, {
            timeout: 12000,
            headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
        });
        const u = res.data && res.data.data && res.data.data.user;
        if (!u) return null;

        const followers = u.follower_count || 0;
        const likes = u.heart_count || 0;
        if (!followers && !likes) return null;

        return {
            followers,
            likes,
            following: u.following_count || 0,
            videos: u.video_count || 0,
            avatar: u.avatar || null,
            nickname: u.nickname || HANDLE,
            verified: Boolean(u.verified),
            signature: u.signature || "",
            source: "mirror-tikwm",
            live: true,
        };
    } catch (e) {
        console.log("[live-stats] Mirror (tikwm) fetch failed:", e.message);
        return null;
    }
}

/* ---------------- Source 3: last real value from cache file ---------------- */

function fromCacheFile() {
    const c = readCacheFile();
    if (!c || !c.followers || !c.likes) return null;
    return {
        followers: c.followers,
        likes: c.likes,
        following: 0,
        videos: 0,
        avatar: null,
        nickname: HANDLE,
        verified: true,
        signature: "",
        source: c.source || "cache",
        live: false,
        updatedAt: c.updatedAt || null,
    };
}

/**
 * getLiveStats() — the one call the routes use.
 * Returns { followers, likes, following, videos, avatar, nickname, verified,
 *           signature, source, live, updatedAt, fetchedAt }
 * or null when truly nothing is available.
 */
async function getLiveStats(force = false) {
    const now = Date.now();

    // 1) fresh memory cache
    if (!force && memoryCache.data && now - memoryCache.at < LIVE_TTL_MS) {
        return { ...memoryCache.data, cached: true };
    }

    // 2) live sources
    const direct = await fromTikTokDirect();
    if (direct && direct.followers && direct.likes) {
        const data = { ...direct, updatedAt: now, fetchedAt: new Date().toISOString() };
        memoryCache = { at: now, data };
        writeCacheFile(data); // write-through keeps old cron/flow compatible
        return data;
    }

    const mirror = await fromMirror();
    if (mirror && mirror.followers && mirror.likes) {
        const data = { ...mirror, updatedAt: now, fetchedAt: new Date().toISOString() };
        memoryCache = { at: now, data };
        writeCacheFile(data);
        return data;
    }

    // 3) last real value from cache file (never invent numbers)
    const cached = fromCacheFile();
    if (cached) {
        const data = { ...cached, fetchedAt: new Date().toISOString() };
        memoryCache = { at: now, data };
        return data;
    }

    return null;
}

module.exports = {
    getLiveStats,
    readCacheFile,
    writeCacheFile,
    HANDLE,
};