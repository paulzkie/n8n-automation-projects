# AI Trend-to-Video Automation (n8n)

An n8n workflow that turns social-media trends into short videos, with a person approving each
step on Telegram.

## Flow

1. **Telegram menu**: the user picks a niche (Fashion, Fitness, Food, Skincare, Tech, or types
   their own), then chooses **Scrape and Create** or **Upload seed video** to work from their own
   clip. Only allowed Telegram user IDs can use the bot.
2. **Collect trends**: pulls trending posts for the niche (Instagram hashtag scraper via Apify),
   then filters and ranks them.
3. **AI analysis**: Claude, OpenAI and Gemini analyse the trend and write a safe video prompt
   (no real people, brands, copyrighted music or on-screen text; risk flags checked in code).
4. **Generate**: the prompt goes to a text-to-video API (Seedance 2.5 via Higgsfield); the
   workflow polls until the video is ready and sends it back on Telegram with the prompt used.
5. **Failure handling**: retry and cancel buttons, timeouts, and a separate **Admin Alerts**
   workflow that messages the admin on Telegram if the main workflow crashes.

Built with REST APIs, webhooks, JSON data flow, conditional routing, polling and retries.

## Files

| File | Purpose |
|---|---|
| `workflows/trend-to-video-mvp.json` | Main workflow (62 nodes) |
| `workflows/trend-to-video-admin-alerts.json` | Error workflow: Telegram alert when the main one fails |

## Setup

1. Import both files into n8n.
2. Create credentials: Telegram bot, OpenAI, Anthropic, Google Gemini, Apify (header auth) and
   Higgsfield (header auth). Select them on the nodes.
3. Replace `YOUR_TELEGRAM_CHAT_ID` and `SECOND_TELEGRAM_USER_ID` with the Telegram user IDs allowed
   to use the bot.
4. In the main workflow's settings, set the **Error workflow** to "Trend-to-Video — Admin Alerts".
