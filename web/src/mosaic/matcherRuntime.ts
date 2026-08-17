import type { MatchPayload } from './matcherTypes';

/**
 * The whole colour-matching pipeline: sRGB -> CIELAB, tile average analysis,
 * a 3-D k-d tree over tile colours, and the greedy per-cell assignment with
 * reuse penalties.
 *
 * IMPORTANT — this function must stay *self-contained*.
 *
 * On web we build the Worker by stringifying this factory
 * (`new Blob(['(' + createMatcherRuntime + ')().install()'])`), which is the
 * only reliable way to ship a worker through Metro's web bundler without a
 * separate build step. That trick works only if the compiled function body
 * references nothing from module scope. So:
 *
 *   - every helper lives *inside* this function,
 *   - no imports are used at runtime (type-only imports erase, so they're fine),
 *   - no classes, generators, or async/await, which can compile to references
 *     to external Babel helpers.
 *
 * The same factory is called directly on native and as the main-thread
 * fallback on web, so there is exactly one implementation of the algorithm.
 */
export function createMatcherRuntime() {
  // ---------------------------------------------------------------------
  // Colour: sRGB -> linear -> XYZ (D65) -> CIELAB
  // ---------------------------------------------------------------------

  const WHITE_X = 0.95047;
  const WHITE_Z = 1.08883;
  const EPS = 216 / 24389; // 0.008856...
  const KAPPA_INV = 841 / 108; // 7.787...

  /** Cache of the 256 possible sRGB byte -> linear-light conversions. */
  const linearLUT = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    linearLUT[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function labF(t: number): number {
    return t > EPS ? Math.cbrt(t) : KAPPA_INV * t + 4 / 29;
  }

  /** Linear-light RGB (0–1) -> Lab, written into `out` at offset `o`. */
  function linearToLab(r: number, g: number, b: number, out: Float32Array, o: number): void {
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE_X;
    const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
    const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / WHITE_Z;
    const fx = labF(x);
    const fy = labF(y);
    const fz = labF(z);
    out[o] = 116 * fy - 16;
    out[o + 1] = 500 * (fx - fy);
    out[o + 2] = 200 * (fy - fz);
  }

  /** Converts a packed RGBA byte buffer to a Lab triplet buffer. */
  function pixelsToLab(rgba: Uint8Array, pixelCount: number): Float32Array {
    const out = new Float32Array(pixelCount * 3);
    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      linearToLab(linearLUT[rgba[p]], linearLUT[rgba[p + 1]], linearLUT[rgba[p + 2]], out, i * 3);
    }
    return out;
  }

  /**
   * Average colour of every tile, in Lab.
   *
   * Averaging happens in *linear* light rather than on gamma-encoded bytes —
   * averaging sRGB directly biases every tile darker, which shows up as a
   * muddy mosaic. Transparent pixels are weighted by alpha so tiles with
   * cut-out corners aren't dragged toward black.
   */
  function analyzeTiles(samples: Uint8Array, tileCount: number, sampleSize: number): Float32Array {
    const perTile = sampleSize * sampleSize;
    const lab = new Float32Array(tileCount * 3);
    for (let t = 0; t < tileCount; t++) {
      const base = t * perTile * 4;
      let r = 0;
      let g = 0;
      let b = 0;
      let wsum = 0;
      for (let i = 0; i < perTile; i++) {
        const p = base + i * 4;
        const a = samples[p + 3] / 255;
        if (a === 0) continue;
        r += linearLUT[samples[p]] * a;
        g += linearLUT[samples[p + 1]] * a;
        b += linearLUT[samples[p + 2]] * a;
        wsum += a;
      }
      if (wsum === 0) {
        // Fully transparent tile: treat as mid grey so it never wins a match
        // by accident but also doesn't produce NaNs in the tree.
        linearToLab(0.5, 0.5, 0.5, lab, t * 3);
      } else {
        linearToLab(r / wsum, g / wsum, b / wsum, lab, t * 3);
      }
    }
    return lab;
  }

  // ---------------------------------------------------------------------
  // k-d tree (3-D, implicit: a permutation array split at medians)
  // ---------------------------------------------------------------------

  // Annotated (rather than inferred from the initializer) because a plain
  // `Float32Array` parameter type and `new Float32Array(0)`'s inferred type
  // disagree on their ArrayBuffer-vs-ArrayBufferLike backing under TS's
  // newer generic typed-array typings; this keeps `pts = tileLab` assignable.
  let pts: Float32Array = new Float32Array(0); // tileCount * 3 Lab values
  let order = new Int32Array(0); // tree layout as a permutation of tile indices
  let treeSize = 0;

  /** Hoare-partition nth_element over `order[lo..hi]` (both inclusive) on `ax`. */
  function nthElement(lo: number, hi: number, k: number, ax: number): void {
    while (lo < hi) {
      const pivot = pts[order[(lo + hi) >> 1] * 3 + ax];
      let i = lo;
      let j = hi;
      while (i <= j) {
        while (pts[order[i] * 3 + ax] < pivot) i++;
        while (pts[order[j] * 3 + ax] > pivot) j--;
        if (i <= j) {
          const tmp = order[i];
          order[i] = order[j];
          order[j] = tmp;
          i++;
          j--;
        }
      }
      if (k <= j) hi = j;
      else if (k >= i) lo = i;
      else break;
    }
  }

  /** Recursively median-splits `order[lo..hi)`; depth picks the axis. */
  function buildRange(lo: number, hi: number, depth: number): void {
    if (hi - lo <= 1) return;
    const mid = (lo + hi) >> 1;
    nthElement(lo, hi - 1, mid, depth % 3);
    buildRange(lo, mid, depth + 1);
    buildRange(mid + 1, hi, depth + 1);
  }

  function buildTree(tileLab: Float32Array, tileCount: number): void {
    pts = tileLab;
    treeSize = tileCount;
    order = new Int32Array(tileCount);
    for (let i = 0; i < tileCount; i++) order[i] = i;
    buildRange(0, tileCount, 0);
  }

  // Query scratch, reused across every cell so matching allocates nothing.
  const MAX_K = 32;
  const bestDist = new Float64Array(MAX_K);
  const bestIdx = new Int32Array(MAX_K);
  let bestCount = 0;
  let k = 1;
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;

  function pushCandidate(d: number, i: number): void {
    if (bestCount < k) {
      let p = bestCount;
      bestCount++;
      while (p > 0 && bestDist[p - 1] > d) {
        bestDist[p] = bestDist[p - 1];
        bestIdx[p] = bestIdx[p - 1];
        p--;
      }
      bestDist[p] = d;
      bestIdx[p] = i;
    } else if (d < bestDist[k - 1]) {
      let p = k - 1;
      while (p > 0 && bestDist[p - 1] > d) {
        bestDist[p] = bestDist[p - 1];
        bestIdx[p] = bestIdx[p - 1];
        p--;
      }
      bestDist[p] = d;
      bestIdx[p] = i;
    }
  }

  /** Worst distance currently in the result set (Infinity until it's full). */
  function worstDist(): number {
    return bestCount < k ? Infinity : bestDist[k - 1];
  }

  function searchRange(lo: number, hi: number, depth: number): void {
    if (hi - lo <= 0) return;
    const mid = (lo + hi) >> 1;
    const i = order[mid];
    const b = i * 3;
    const d0 = q0 - pts[b];
    const d1 = q1 - pts[b + 1];
    const d2 = q2 - pts[b + 2];
    pushCandidate(d0 * d0 + d1 * d1 + d2 * d2, i);

    const ax = depth % 3;
    const delta = ax === 0 ? d0 : ax === 1 ? d1 : d2;
    if (delta < 0) {
      searchRange(lo, mid, depth + 1);
      // Only cross the splitting plane if something closer could live there.
      if (delta * delta < worstDist()) searchRange(mid + 1, hi, depth + 1);
    } else {
      searchRange(mid + 1, hi, depth + 1);
      if (delta * delta < worstDist()) searchRange(lo, mid, depth + 1);
    }
  }

  /** Fills the scratch buffers with the `want` nearest tiles to (l, a, b). */
  function nearest(l: number, a: number, bb: number, want: number): void {
    q0 = l;
    q1 = a;
    q2 = bb;
    k = Math.max(1, Math.min(MAX_K, Math.min(want, treeSize)));
    bestCount = 0;
    searchRange(0, treeSize, 0);
  }

  // ---------------------------------------------------------------------
  // Assignment
  // ---------------------------------------------------------------------

  type Job = {
    assignment: Int32Array;
    tileLab: Float32Array;
    targetLab: Float32Array;
    usage: Int32Array;
    gridW: number;
    gridH: number;
    rowsDone: number;
    totalRows: number;
    candidates: number;
    maxReuse: number;
    reusePenalty: number;
    neighborRadius: number;
    neighborPenalty: number;
  };

  /**
   * True when `tile` already appears within `r` cells of (cx, cy). Only cells
   * earlier in row-major order have been assigned, so we scan the rows above
   * plus the cells to the left on the current row.
   */
  function neighborUses(job: Job, cx: number, cy: number, tile: number, r: number): boolean {
    const { assignment, gridW } = job;
    for (let dy = -r; dy <= 0; dy++) {
      const y = cy + dy;
      if (y < 0) continue;
      const maxDx = dy === 0 ? -1 : r;
      for (let dx = -r; dx <= maxDx; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= gridW) continue;
        if (assignment[y * gridW + x] === tile) return true;
      }
    }
    return false;
  }

  /** Analyses tiles (unless cached), builds the tree, and prepares the job. */
  function begin(payload: MatchPayload): Job {
    const tileLab =
      payload.tileLab && payload.tileLab.length === payload.tileCount * 3
        ? payload.tileLab
        : analyzeTiles(payload.samples as Uint8Array, payload.tileCount, payload.sampleSize);

    buildTree(tileLab, payload.tileCount);

    const cells = payload.gridW * payload.gridH;
    const assignment = new Int32Array(cells);
    assignment.fill(-1);

    return {
      assignment,
      tileLab,
      targetLab: pixelsToLab(payload.targets, cells),
      usage: new Int32Array(payload.tileCount),
      gridW: payload.gridW,
      gridH: payload.gridH,
      rowsDone: 0,
      totalRows: payload.gridH,
      candidates: payload.candidates,
      maxReuse: payload.maxReuse,
      reusePenalty: payload.reusePenalty,
      neighborRadius: payload.neighborRadius,
      neighborPenalty: payload.neighborPenalty,
    };
  }

  /**
   * Assigns up to `rowBudget` grid rows. Returns true when the job is done.
   * Chunking by row is what lets both the worker and the native driver report
   * progress and stay cancellable without blocking for the whole grid.
   */
  function step(job: Job, rowBudget: number): boolean {
    const endRow = Math.min(job.totalRows, job.rowsDone + Math.max(1, rowBudget));
    const { gridW, targetLab, assignment, usage } = job;

    for (let y = job.rowsDone; y < endRow; y++) {
      for (let x = 0; x < gridW; x++) {
        const cell = y * gridW + x;
        const t3 = cell * 3;
        nearest(targetLab[t3], targetLab[t3 + 1], targetLab[t3 + 2], job.candidates);

        let chosen = -1;
        let chosenScore = Infinity;
        // Fallback ignores the hard reuse cap, so a small tile set can still
        // fill a large grid instead of failing to place anything.
        let fallback = -1;
        let fallbackScore = Infinity;

        for (let c = 0; c < bestCount; c++) {
          const tile = bestIdx[c];
          const used = usage[tile];
          let score = bestDist[c] + used * job.reusePenalty;
          if (
            job.neighborRadius > 0 &&
            job.neighborPenalty > 0 &&
            neighborUses(job, x, y, tile, job.neighborRadius)
          ) {
            score += job.neighborPenalty;
          }
          if (score < fallbackScore) {
            fallbackScore = score;
            fallback = tile;
          }
          if (job.maxReuse > 0 && used >= job.maxReuse) continue;
          if (score < chosenScore) {
            chosenScore = score;
            chosen = tile;
          }
        }

        const pick = chosen >= 0 ? chosen : fallback >= 0 ? fallback : 0;
        assignment[cell] = pick;
        usage[pick]++;
      }
    }

    job.rowsDone = endRow;
    return job.rowsDone >= job.totalRows;
  }

  /** Runs a whole job synchronously. Used by the worker's message loop. */
  function run(payload: MatchPayload, onProgress?: (v: number) => void): Job {
    const job = begin(payload);
    while (!step(job, 8)) {
      if (onProgress) onProgress(job.rowsDone / job.totalRows);
    }
    if (onProgress) onProgress(1);
    return job;
  }

  /**
   * Worker entry point. Injected as `(factory)().install()` into a Blob URL.
   * Progress is throttled to ~15 Hz so postMessage doesn't dominate the run.
   */
  function install(): void {
    const scope: any = self as any;
    scope.onmessage = function (event: any) {
      const msg = event.data;
      if (!msg || msg.type !== 'match') return;
      try {
        let last = 0;
        const job = run(msg.payload, function (v: number) {
          const now = Date.now();
          if (now - last > 66) {
            last = now;
            scope.postMessage({ type: 'progress', value: v });
          }
        });
        scope.postMessage(
          { type: 'done', assignment: job.assignment, tileLab: job.tileLab },
          [job.assignment.buffer, job.tileLab.buffer]
        );
      } catch (err: any) {
        scope.postMessage({ type: 'error', message: String((err && err.message) || err) });
      }
    };
  }

  return {
    analyzeTiles,
    pixelsToLab,
    begin,
    step,
    run,
    install,
  };
}

export type MatcherRuntime = ReturnType<typeof createMatcherRuntime>;
export type MatchJob = ReturnType<MatcherRuntime['begin']>;
