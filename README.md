# n8n Automation Projects

AI automation workflows built with [n8n](https://n8n.io) by Paul Fradejas.
Each folder is a separate project with its own README.

| Project | What it does |
|---|---|
| [**BuildHawk: AI Employee Bots**](buildhawk-ai-employees/) | Three AI "employee" bots for a residential builder (Contract Admin, Finance, Head of Operations) with a human approval gateway, per-bot MySQL logins, a tamper-proof audit log and read-only Xero. Runs locally with sample data. |
| [**AI Trend-to-Video Automation**](ai-trend-to-video/) | A Telegram bot: pick a niche, it scrapes trending posts, analyses them with AI, writes a safe video prompt and generates the video through a video API, with retries and admin alerts. |
| [**AI Brand Creative Generation**](ai-brand-creative/) | Generates up to 10 on-brand marketing images per request with OpenAI image APIs and brand assets, Gemini as a fallback, resizing, and Telegram delivery. |

## Using these workflows

1. In n8n: **Workflows > Import from file** and pick the JSON files.
2. Create your own credentials (OpenAI, Telegram, etc.) and select them on the nodes that ask for one.
3. Replace placeholders such as `YOUR_TELEGRAM_CHAT_ID` and `@your_image_bot`.

## What was removed before publishing

API keys never appear in n8n workflow files (n8n stores them encrypted in its own database).
On top of that, these exports had webhook IDs, credential IDs, saved test data, chat and user IDs,
account details and client brand names removed or replaced with placeholders.
