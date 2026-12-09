# Free Scanner

A free document scanner that runs in your phone's browser. No ads, no watermark, no account. Photos never leave the device.

## Files

| File | What it is |
|---|---|
| `index.html` | The page and its styles |
| `app.js` | Camera, edge editor, pages, sharing |
| `core.js` | Edge detection, flattening, Document filter, PDF writer |
| `sw.js` | Offline cache |
| `manifest.json`, `*.png` | Lets you install it on the home screen |
| `vendor/opencv.js` | *(optional)* the 10 MB edge-detection engine. If it's missing, the app loads the same pinned version from cdn.jsdelivr.net once and keeps it offline after that. |
| `serve.ps1` | Local test server: `powershell -ExecutionPolicy Bypass -File serve.ps1`, then open http://localhost:8765 |
| `test.js`, `tests/e2e.spec.js`, `package.json` | Tests (need Node.js: `npm i`, `npx playwright install chromium`, `npm test`) |

## Publish on GitHub Pages (free, gives you the HTTPS link)

The camera and Share only work on an **https://** address, so it has to be hosted.

1. Sign in at https://github.com (create a free account if needed).
2. Click **+** (top right) → **New repository**. Name it `scanner`, keep it **Public**, click **Create repository**.
3. On the new repo page click **uploading an existing file**.
4. Open the `scanner` folder on your Desktop, select **everything inside it** (`index.html`, `app.js`, `core.js`, `sw.js`, `manifest.json`, the `.png` icons, and the rest) and drag it into the browser. Click **Commit changes**.
   - Drag the files *inside* the folder, not the folder itself. `index.html` must sit at the top level of the repo.
5. Go to **Settings** → **Pages** (left menu). Under *Build and deployment*, set Source = **Deploy from a branch**, Branch = **main**, folder = **/ (root)**. Click **Save**.
6. Wait 1–2 minutes and refresh that page. It shows your link: `https://<your-username>.github.io/scanner/`.

**Updating later:** upload the changed files the same way. Phones pick up the new version the next time they open the app online.

## Add it to your home screen

Open your `https://<your-username>.github.io/scanner/` link first.

**iPhone (Safari):** tap the **Share** button (square with an arrow) → scroll down → **Add to Home Screen** → **Add**. You must use Safari for this step.

**Android (Chrome):** tap the **⋮** menu → **Install app** (or **Add to Home screen**) → **Install**.

The first time you tap **Camera**, allow camera access. After that, the app opens straight into the camera.

## 1-minute phone check

1. Open the app from the home screen. Tap **Camera** and allow access. You should see the live picture right away.
2. Point it at a sheet of paper. A green outline should follow the page.
3. Tap the red button twice, then **Done (2)**. Tap **Use** on each page.
4. Tap **Share PDF (2)** and pick WhatsApp, Telegram or Mail. The PDF should be attached.

If something fails, tap **ⓘ** (Diagnostics) → **Copy**, and send that text. It shows whether the page is on HTTPS, the camera permission state, whether the phone can share PDFs, and the last error.
