# GoForMosaic — booth web app

Static SPA for the goformosaic.com booth demo: visitor scans a QR, everything
happens on their own phone, nothing leaves the device but the DETAILS form.

## Develop

```
npm install
npm run dev
```

`getUserMedia` requires a secure context. `localhost` counts as one, so plain
`npm run dev` is fine for camera testing on your own machine; testing from a
phone on the venue wifi needs either a tunnel (ngrok, Cloudflare Tunnel) or a
deploy, both HTTPS.

## Deploy

Built for Vercel: a static Vite build plus one function at `api/lead.ts`
(auto-detected, no extra config needed). Any static host + serverless
function provider works with a thin adapter around that one handler.

TLS on the real domain is a hard prerequisite, not a nice-to-have — the
camera runs on the visitor's phone now, so the secure-context requirement is
on `goformosaic.com`, not a booth laptop.

### Environment variables

- `GOOGLE_SHEETS_WEBAPP_URL` — an Apps Script Web App deployment URL that
  appends a row to the lead-capture Sheet. See the setup comment at the top
  of `api/lead.ts`.

## QR code

Encode `https://www.goformosaic.com/?event=<id>&booth=<id>` per event/booth
so leads carry attribution. The app reads those params once on load and
carries them through the flow in `sessionStorage`
(`src/lib/query.ts`).

## Tiles

Every tile is a small crop of the visitor's own photo (`sampleTilesFromPhoto`
in `src/mosaic/engine.ts`) — there's no external tile pack. `natureAtlas.ts`,
`proceduralTiles.ts` and `public/tiles/` are leftover infrastructure from an
earlier "mosaic of curated nature photos" direction; nothing imports them
anymore. Safe to delete once that direction is confirmed dead, kept for now
in case it comes back.

## Known gaps to close before a real launch

- **Icons**: `public/favicon.svg` is a placeholder mark. Manifest/home-screen
  icons need real branded PNGs — see the comment in `vite.config.ts`.
- **MP4 container**: browsers vary in whether `MediaRecorder` can produce a
  true `.mp4` container client-side (Safari can; Chrome/Firefox generally
  record WebM). `recordAnimationVideo` picks the best available format and
  labels the saved file accordingly rather than mislabeling a WebM as MP4 —
  worth knowing before assuming every visitor's "Save animation" file is
  literally an `.mp4`.
