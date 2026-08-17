import { BLEND_ALPHA, type MosaicPlan } from './types';

/**
 * Cluster-based tile-gather animation. Individually tweening thousands of
 * tiles won't hit frame rate, so cells are grouped into ~40 spatial clusters
 * that fly in and land together, staggered so the whole grid fills over
 * ANIM_DURATION_MS.
 *
 * Deterministic: cluster membership and timing depend only on the grid size,
 * so the same schedule drives the on-screen BUILD canvas and every encoded
 * canvas (export JPEG base, MP4, GIF) — they are, frame for frame, the same
 * animation.
 */

export const CLUSTER_COLS = 8;
export const CLUSTER_ROWS = 5;
export const CLUSTER_COUNT = CLUSTER_COLS * CLUSTER_ROWS; // 40
export const ANIM_DURATION_MS = 3000;
export const HOLD_MS = 1000;
export const TOTAL_MS = ANIM_DURATION_MS + HOLD_MS;

type Cluster = {
  cells: number[];
  /** Grid-space bounding rect, [x0,x1) x [y0,y1) — clusters are built as rectangular blocks. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  startMs: number;
  durationMs: number;
  dirX: number;
  dirY: number;
};

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

/** Deterministic PRNG (xorshift32) — same stagger order on every run. */
function makeRandom(seed: number) {
  let s = seed >>> 0 || 1;
  return function next(): number {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function buildClusters(grid: number): Cluster[] {
  const clusters: Cluster[] = [];
  for (let cy = 0; cy < CLUSTER_ROWS; cy++) {
    for (let cx = 0; cx < CLUSTER_COLS; cx++) {
      const x0 = Math.floor((cx * grid) / CLUSTER_COLS);
      const x1 = Math.floor(((cx + 1) * grid) / CLUSTER_COLS);
      const y0 = Math.floor((cy * grid) / CLUSTER_ROWS);
      const y1 = Math.floor(((cy + 1) * grid) / CLUSTER_ROWS);
      const cells: number[] = [];
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) cells.push(y * grid + x);
      }
      // Fly in from the direction away from the canvas centre, so clusters
      // enter from just off whichever edge they're nearest to.
      const centerX = (cx + 0.5) / CLUSTER_COLS - 0.5;
      const centerY = (cy + 0.5) / CLUSTER_ROWS - 0.5;
      const len = Math.hypot(centerX, centerY) || 1;
      clusters.push({ cells, x0, y0, x1, y1, startMs: 0, durationMs: 0, dirX: centerX / len, dirY: centerY / len });
    }
  }

  // Deterministic shuffle of stagger order so the fill doesn't read as a
  // mechanical raster scan.
  const rand = makeRandom(1337);
  const order = clusters.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  const perClusterDuration = 700;
  const span = Math.max(1, ANIM_DURATION_MS - perClusterDuration);
  order.forEach((clusterIndex, rank) => {
    clusters[clusterIndex].startMs = (rank / Math.max(1, order.length - 1)) * span;
    clusters[clusterIndex].durationMs = perClusterDuration;
  });

  return clusters;
}

export type AnimationDriver = {
  /** Draws the frame at `elapsedMs` into a `canvasSize`x`canvasSize` context. */
  drawFrame: (ctx: CanvasRenderingContext2D, elapsedMs: number, canvasSize: number) => void;
  reset: () => void;
};

/** One driver per render target (display canvas, export canvas, GIF canvas, ...). */
export function createAnimationDriver(plan: MosaicPlan, cellPx: number): AnimationDriver {
  const clusters = buildClusters(plan.grid);
  const size = plan.grid * cellPx;
  const settled = document.createElement('canvas');
  settled.width = size;
  settled.height = size;
  const sctx = settled.getContext('2d')!;
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  const finished = new Set<number>();

  function drawCellFlat(ctx: CanvasRenderingContext2D, cell: number) {
    const gx = cell % plan.grid;
    const gy = (cell / plan.grid) | 0;
    const tile = plan.tileImages[plan.assignment[cell]];
    if (tile) ctx.drawImage(tile, gx * cellPx, gy * cellPx, cellPx, cellPx);
  }

  /**
   * Tiles a whole cluster, then tints just that cluster's rect toward its
   * true colours (nearest-neighbour, one draw call) — the animated
   * equivalent of engine.ts's applyColorBlend, scoped to what's actually
   * landed so far. Applying the blend to the *whole* canvas every frame
   * would tint cells that haven't arrived yet, spoiling the reveal.
   */
  function settleCluster(c: Cluster) {
    for (const cell of c.cells) drawCellFlat(sctx, cell);
    sctx.save();
    sctx.imageSmoothingEnabled = false;
    sctx.globalAlpha = BLEND_ALPHA;
    sctx.drawImage(
      plan.targetColors,
      c.x0,
      c.y0,
      c.x1 - c.x0,
      c.y1 - c.y0,
      c.x0 * cellPx,
      c.y0 * cellPx,
      (c.x1 - c.x0) * cellPx,
      (c.y1 - c.y0) * cellPx
    );
    sctx.restore();
  }

  function drawFrame(ctx: CanvasRenderingContext2D, elapsedMs: number, canvasSize: number) {
    for (let i = 0; i < clusters.length; i++) {
      if (finished.has(i)) continue;
      const c = clusters[i];
      if (elapsedMs >= c.startMs + c.durationMs) {
        settleCluster(c);
        finished.add(i);
      }
    }

    ctx.clearRect(0, 0, canvasSize, canvasSize);
    ctx.drawImage(settled, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (let i = 0; i < clusters.length; i++) {
      if (finished.has(i)) continue;
      const c = clusters[i];
      const raw = (elapsedMs - c.startMs) / c.durationMs;
      if (raw <= 0) continue;
      const p = Math.min(1, raw);
      const ease = easeOutCubic(p);
      const scale = 1.15 - 0.15 * ease;
      const offMag = (1 - ease) * canvasSize * 0.55;
      const offX = c.dirX * offMag;
      const offY = c.dirY * offMag;

      for (const cell of c.cells) {
        const gx = cell % plan.grid;
        const gy = (cell / plan.grid) | 0;
        const tile = plan.tileImages[plan.assignment[cell]];
        if (!tile) continue;
        const cx = gx * cellPx + cellPx / 2 + offX;
        const cy = gy * cellPx + cellPx / 2 + offY;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(scale, scale);
        ctx.drawImage(tile, -cellPx / 2, -cellPx / 2, cellPx, cellPx);
        ctx.restore();
      }
    }
  }

  function reset() {
    finished.clear();
    sctx.clearRect(0, 0, size, size);
  }

  return { drawFrame, reset };
}
