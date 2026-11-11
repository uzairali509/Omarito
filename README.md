# Omari.to Website — Complete Project

Fan hub for TikTok creator **@omari.to** (Omar Aliyev, Almaty 🇰🇿) — videos, live follower/like
counters, verified live rankings, player pages, login + comments, and visitor tracking.

```
Omarito-Complete/
├── index.html                  ← Homepage (followers + total likes counters)
├── Codes/                      ← Frontend (pages, CSS, JS, vendor libs)
├── Public/                     ← Images (logo, profile pics, backgrounds)
└── tiktok-live-followers/      ← Backend (Express + MongoDB + node-cron)
    ├── server.js               ← Entry point (port 3000)
    ├── cron.js                 ← Scheduled jobs (video sync, stats, rankings, thumbnails)
    ├── routes/                 ← socialRoutes, videoRoutes, authRoutes, trackingRoutes
    ├── services/               ← liveTiktokService, rankingService, thumbnailService, apifyService
    ├── models/                 ← Video, Ranking, User, Like, Comment, Favorite, Message, LoginLog
    ├── scripts/                ← sync + seed + refresh utilities (cron in-se call hoti hain)
    ├── accountStatsCache.json  ← Last-known-good REAL follower/like values (auto-updated)
    └── .env.example            ← Env template (REAL .env kabhi project me nahi hoti)
```

---

## 1) Requirements

| Tool | Version |
|---|---|
| Node.js | 18+ (20/22 recommended) |
| MongoDB | 6+ local ya MongoDB Atlas (cloud) |

## 2) Setup (5 minutes)

```bash
# 1. Backend folder me jao
cd tiktok-live-followers

# 2. Dependencies install
npm install

# 3. Env file banao
cp .env.example .env
#    → .env kholo aur KAM AZ KAM ye 2 values daalo:
#      MONGO_URI=mongodb://127.0.0.1:27017/omarito
#      JWT_SECRET=koi-lambi-random-string

# 4. Server start
npm start
#    ✔ "Server running http://localhost:3000"
#    ✔ "MongoDB Connected"
```

Browser me kholo: **http://localhost:3000** — homepage (index.html) backend khud serve karta hai.
Frontend ka har page backend ke through chalta hai, alag Live Server ki zaroorat nahi.

## 3) Kya cheez kaise update hoti hai (automation)

| Data | Source | Update mechanism |
|---|---|---|
| Followers + Total Likes | LIVE `tiktok.com/@omari.to` scrape → `tikwm.com` mirror → last verified cache file | Har request par live try (60s cache); frontend 30s polling; cron har 6h refresh (`ACCOUNT_STATS_REFRESH_INTERVAL_HOURS`) |
| Rankings (World / Asia / Kazakhstan) | LIVE Wikipedia "List of most-followed TikTok accounts" top-50 | Har request par live fetch + 60 min cache; cron har 6h; fresh DB par verified snapshot auto-seed |
| Videos (TikTok) | Apify TikTok Scraper (token chahiye) | Cron har 5 min (`TIKTOK_SYNC_INTERVAL_MINUTES`) |
| Thumbnails | TikTok CDN (signed URLs expire hote hain) | Cron har 6h refresher |
| YouTube videos | YouTube Data API v3 (backend proxy) | `scripts/syncYouTube.js` / manual list |

**Important — kabhi 0 nahi dikhega:** agar TikTok/mirror temporarily block ho to followers/likes
apni **last verified value** par rehte hain (`accountStatsCache.json`, source + updated-time ke
saath). Numbers sirf REAL sources se aate hain — kabhi fake/hardcoded nahi.

## 4) G:\TikTok Web me copy kaise karein

1. ZIP extract karo (e.g. `C:\Temp\Omarito-Complete`).
2. **Pehle apni current `G:\TikTok Web` ki copy backup** folder me rakh lo.
3. Ye copy karo:
   - `index.html` → `G:\TikTok Web\index.html` (replace)
   - `Codes\` ke andar ki sab files → `G:\TikTok Web\Codes\` (replace/merge —
     player.html, script.js, videos.html, About.html, tracker.js, visitors.html updated hain)
   - `Public\` → `G:\TikTok Web\Public\` (kuch badla nahi, lekin complete rehta hai)
   - `tiktok-live-followers\` ke andar ki sab files → `G:\TikTok Web\tiktok-live-followers\`
4. **Apni `.env` overwrite MAT karo** — ZIP me `.env` hai hi nahi, sirf `.env.example` hai.
   Naya add hua variable: `YOUTUBE_API_KEY` (apni existing YouTube key daal do — detail neeche).
5. Backend restart: `Ctrl+C` phir `npm start`.

## 5) Security notes (zaroor parho)

- **YouTube API key frontend se hata di gayi hai** — pehle `Codes/videos.html` me hardcoded thi
  (koi bhi browser me dekh sakta tha). Ab backend proxy `/youtube-video-details` use hota hai jo
  key ko `.env` (`YOUTUBE_API_KEY`) me rakhta hai.
  ⚠️ Purani key GitHub par public ho chuki hai — **Google Cloud Console me usay rotate/restrict**
  kar dena (YouTube Data API v3 + HTTP-referrer restriction recommended).
- ZIP me `.env` shamil NAHI hai. `.env.example` ke placeholders se apni `.env` banao.
- `ADMIN_KEY` set karo agar `/api/track/logins` (visitors page) protect karna hai.

## 6) Data sources (sab REAL, verifiable)

- **TikTok profile**: `https://www.tiktok.com/@omari.to` (direct page JSON scrape)
- **Mirror**: `https://tikwm.com/api/user/posts` (tokenless fallback)
- **Verified snapshot**: 04-Nov-2026 capture — followers **60,800,000**, total likes **839,500,000**
  (TikTok page + Social Blade cross-check 60.7M / 838.1M) — `accountStatsCache.json`
- **Rankings**: Wikipedia "List of most-followed TikTok accounts" top-50 — World **#24**,
  Asia **#7**, Kazakhstan **#1** (as of 2026-10-23; live re-verified 2026-11-10 via Wikipedia API)
- **YouTube**: official channel `@Omari_to`

## 7) Troubleshooting

| Masla | Hal |
|---|---|
| `MongoDB Connected` nahi aata | `MONGO_URI` check karo; local mongod chal raha hai? Atlas IP whitelist? |
| Followers 0 dikhe (naya server) | `tiktok-live-followers/accountStatsCache.json` mojood hona chahiye (ZIP me shamil hai). 1-2 min do — cron/live fetch value la aayega |
| Rankings "Rank unavailable" | Wikipedia host se reachable hona chahiye (descriptive UA backend bhejta hai). Fresh DB par 8s me verified snapshot auto-seed hota hai |
| Videos sync nahi hoti | `.env` me `APIFY_TOKEN` daalo (Apify console se) |
| Port 3000 busy | Doosra process band karo ya `server.js` me PORT badlo |
| YouTube videos tab khali | `.env` me `YOUTUBE_API_KEY` daalo (page ka manual fallback phir bhi thumbnails dikhata hai) |

## 8) Manual scripts (zaroorat par)

```bash
cd tiktok-live-followers
node scripts/seedRankings.js          # verified rankings DB me seed
node scripts/refreshAccountStats.js   # followers/likes abhi refresh
node scripts/syncVideos.js            # TikTok videos abhi sync
node scripts/syncYouTube.js           # YouTube videos sync
```
