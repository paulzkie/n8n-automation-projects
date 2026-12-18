# AI Brand Creative Generation (n8n)

An n8n image tool that generates on-brand marketing images for AI agents or people to request.

## Flow

1. **Start Image Job** (fast front): accepts a request and starts the generator in the background,
   replying right away so slow image generation never hits an AI agent's tool timeout.
2. **Generate Images**:
   - takes a prompt, brand, mode (acquisition or retargeting), size and how many images (1 to 10);
   - reads the brand's logo and up to 3 reference ads from `<ASSET_ROOT>/<brand>/`;
   - generates with the **OpenAI image edits API** (logo and references attached), falling back to
     **Google Gemini** image generation if OpenAI fails, with retries;
   - resizes to the requested size and delivers the images on **Telegram**, with a draft review
     prompt.

## Files

| File | Purpose |
|---|---|
| `workflows/start-image-job.json` | Fast front: starts a job and returns immediately |
| `workflows/generate-images.json` | The generator (27 nodes) |

## Setup

1. Import both files into n8n.
2. Create credentials: OpenAI, Google Gemini and a Telegram bot; select them on the nodes.
3. Put each brand's assets in `<ASSET_ROOT>/<brand>/` (a `logo` file plus reference ads) and list
   your brand folder names in the `BRANDS` array in the code node (placeholders: `brand-a`,
   `brand-b`, `brand-c`).
4. Replace `YOUR_TELEGRAM_CHAT_ID` and `@your_image_bot` with your admin chat ID and bot.
5. In **Start Image Job**, point the "Execute Workflow" node at your imported **Generate Images**.
