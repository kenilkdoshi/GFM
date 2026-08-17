# Mosaic

Take a photo, get it back rebuilt out of hundreds of small tiles. One Expo
codebase ships to iOS, Android and the browser.

## Running it

```bash
npm install
npx expo install --fix   # reconcile dependency versions with your Expo SDK
npm run web              # browser
npm run ios              # iOS simulator / device
npm run android          # Android emulator / device
```

`expo-camera`, `expo-media-library` and `@shopify/react-native-skia` include
native code, so the native targets need a development build
(`npx expo run:ios` / `npx expo run:android`) rather than Expo Go.

> The dependency versions in `package.json` were written against Expo SDK 54.
> Run `npx expo install --fix` once before the first build — it pins every
> package to the exact version your installed SDK expects.

## The flow

1. **Capture** — live preview, shutter, front/back toggle, and a gallery
   fallback that reaches every downstream feature, so a denied camera
   permission is never a dead end.
2. **Configure** — grid density (20–150 tiles wide), tile source, colour blend
   (0–100%), tile repetition, output size. A live readout shows the resulting
   cell count and pixel dimensions.
3. **Generate** — phased progress with a working Cancel.
4. **Result** — pinch / double-tap / button zoom up to 8×, then save or share.

## How the mosaic is built

| Step | What happens |
| --- | --- |
| Target colours | The source is drawn once at exactly `gridW × gridH`, so each pixel *is* a cell's target colour — the hardware scaler does the box-filtering. |
| Tile analysis | Every tile is reduced to 16×16 and averaged **in linear light**, then converted to CIELAB. Averaging gamma-encoded sRGB directly biases every tile darker and yields a muddy mosaic. |
| Index | Tile Lab values go into a 3-D k-d tree — an implicit one (a permutation array recursively split at medians), so there are no node objects to allocate. |
| Match | Per cell, the k nearest tiles come back from the tree, then get re-scored with reuse penalties; lowest score wins. |
| Composite | Tiles are drawn into an offscreen surface at output resolution. |
| Blend | The per-cell colour image is drawn *once* over the whole canvas with nearest-neighbour scaling at the blend alpha. That is mathematically identical to tinting each tile individually, in one draw call instead of tens of thousands. |

**Distance is perceptual, not RGB.** Nearest-neighbour runs on squared CIELAB
distance, so "close" means close *to the eye*. The reuse penalties are tuned
against that same scale: two clearly different colours sit in the hundreds to
low thousands, which is why `neighborPenalty` is 350 (Reduce) or 1200 (Avoid).

**Tile repetition** is a three-way setting rather than a raw number:

- *Allow* — pure nearest neighbour.
- *Reduce* — a small per-use penalty plus a penalty for reappearing within 1 cell.
- *Avoid* — a hard cap of 1.5× a tile's fair share of the grid, plus a heavy
  penalty within 2 cells. If every candidate is capped out, the matcher falls
  back to the best one rather than failing — a small tile set can still fill a
  large grid.

## Architecture

```
App.tsx                    three-screen state machine
src/mosaic/
  matcherRuntime.ts        Lab + k-d tree + assignment  (the only copy)
  engine.ts                native: Skia
  engine.web.ts            web: Canvas2D + Worker
  proceduralTiles.ts       the bundled tile set
  tileCache.ts             persistent Lab averages
src/components/            CameraCapture{,.web}, ZoomableImage, Slider, …
src/lib/                   picker{,.web}, output{,.web}
```

Platform splits use Metro's `.web.ts` resolution: import `./engine`, get the
Canvas2D one in the browser and the Skia one on device. Skia is therefore never
pulled into the web bundle.

### One matcher, three platforms

`createMatcherRuntime()` is a single self-contained factory. On web it is
stringified into a Blob URL to build the Worker:

```js
new Blob([`(${createMatcherRuntime.toString()})().install()`])
```

That is the only reliable way to ship a worker through Metro's web bundler
without a separate build step, and it means the worker, the main-thread
fallback and the native path all run *the same code* rather than two
implementations that drift. The cost is a constraint: nothing inside that
function may reference module scope — no imports with runtime values, no
classes, no `async`. It is commented as such at the top of the file.

### The bundled tiles are generated, not shipped

The default set is ~300 abstract texture tiles produced as raw RGBA buffers in
pure TypeScript. A `Uint8Array` becomes an `ImageBitmap` on web and a Skia
image on native, so one generator feeds both engines — no asset bundle, no
300-entry require manifest, no decode cost.

It also makes for *better mosaics*. Hue walks by the golden angle, lightness
across five tiers and saturation across four, with every 11th tile pulled
toward neutral so greys and skin tones have honest matches. A scraped photo set
clusters around muddy mid-tones and leaves holes in colour space; this doesn't.

To use real photography instead, pick "My photos" in the app — or replace
`getBundledTiles()` with something that loads your own images and returns the
same `{id, width, height, pixels}` shape. Nothing else changes.

## Performance

- **Web** — colour analysis and matching run in a Web Worker. Bitmaps stay on
  the main thread (transferring one moves ownership, and compositing needs them
  back); what crosses is ~300 KB of 16×16 samples plus the downscaled target,
  which is the part that is actually CPU-bound. Buffers are cloned rather than
  transferred so the main-thread fallback stays possible if the worker can't
  start (a strict CSP, an old browser).
- **Output** is capped at 4096 px on the long edge, and cell size is always a
  whole number of pixels so tiles stay aligned under zoom.
- **Tile averages are cached** by source id in AsyncStorage (localStorage on
  web), so a set is analysed once — across launches, not just per session. The
  id embeds the tile count, so editing a set invalidates it.

### Native threading

On native, the heavy pixel work — scaling, drawing tens of thousands of tiles,
JPEG encode — is already inside Skia's native code and off the JS thread. What
remains in JS is Lab conversion and the k-d tree search, and that is driven in
row-sized chunks with an `await` between them, which keeps progress painting
and Cancel responsive.

This is a deliberate trade-off rather than a true second thread. Moving the
search onto a Reanimated worklet runtime would take it fully off the JS thread,
at the cost of a Babel plugin, a worklets runtime and new-architecture
coupling — and the chunked driver is enough to keep the UI at interactive
frame rates for the grid sizes this app allows. If you raise `MAX_GRID` well
past 150, revisit it.

## Status / what is not verified

**This code has never been executed.** It was written on a machine with no
Node, npm or Xcode available, so nothing has been installed, type-checked,
built or run. The logic has been desk-checked, not tested. Expect the first
`npm install && npx tsc --noEmit` to surface some fixes. Places most worth
checking first:

- **Dependency versions** — hand-written from the SDK 54 line. `npx expo
  install --fix` is the authority.
- **Skia API surface** — `Surface.MakeOffscreen`, `Image.MakeImage`,
  `readPixels`, `drawImageRectOptions` and `encodeToBase64` are used against
  react-native-skia v2 signatures.
- **`expo-file-system/legacy`** — the SDK 54 import path for
  `writeAsStringAsync`. Older or newer SDKs move it.
- **4096 px on low-end devices** — a 4096² RGBA surface is ~67 MB. The UI warns
  about this on native; 2048 is the default for a reason.
