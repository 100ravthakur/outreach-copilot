# Outreach Copilot Clipper (Chrome extension)

Clip the page you are looking at into Outreach Copilot: a LinkedIn profile or post, a company website, a careers page, or a news article. The page is saved to the matching contact (or the person is added as a new contact), and in the app **Pull out the facts** turns it into research for the email.

- It reads only the tab you are on, and only when you click the extension. Nothing runs in the background, and it never opens or scrolls LinkedIn by itself.
- Select part of a page first to clip just that part.
- Needs the Outreach Copilot **server** (accounts). It does not work with the browser-only version.
- LinkedIn's terms do not allow extensions that copy its pages. Clipping one page at a time, by hand, is low risk, but use it with that in mind.

## Install (Chrome or Edge)

1. Get the `extension` folder (from the GitHub repo, or unzip `outreach-copilot-clipper.zip`). Keep the folder somewhere permanent.
2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder.
4. Pin it: click the puzzle icon in the toolbar, then the pin next to **Outreach Copilot Clipper**.

## Connect it once

1. In the Outreach Copilot app (signed in), open **Settings → Browser extension** and click **Create key**.
2. Click the extension icon. Paste the **Server address** and the **Extension key**, then **Connect**.

The key lasts 180 days. Keep it private like a password: anyone who has it can add pages and contacts to your account until it expires (keys cannot be cancelled early yet).

## Use it

1. Open a LinkedIn profile, a post, or any company or news page.
2. Click the extension icon.
3. Choose the contact it found and click **Add here**, or on a new person's profile click **Add contact and clip this page**. You can also search for any contact.
4. In the app, open the contact (or its card on Today) and click **Pull out the facts**.

## Files

- `manifest.json`: Manifest V3; permissions `activeTab`, `scripting`, `storage` only.
- `popup.html`, `popup.css`, `popup.js`: the popup. `capturePage()` in `popup.js` is the code that runs in the page.
- `make-icons.cjs`: rebuilds `icons/`.
- Local testing: `npm run build && npm run dev:server`, then open `http://localhost:8080/extension-preview/popup.html` (the popup runs as a normal page there).
