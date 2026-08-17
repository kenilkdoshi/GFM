/**
 * Kept in a separate module from `matcherRuntime` because these types are
 * imported *type-only* by the runtime — anything with a runtime value would
 * break the stringify-into-a-Worker trick documented there.
 */
export type MatchPayload = {
  gridW: number;
  gridH: number;
  /** gridW * gridH RGBA bytes: the source downscaled to one pixel per cell. */
  targets: Uint8Array;
  tileCount: number;
  /** Tiles are analysed from a sampleSize x sampleSize downscale. */
  sampleSize: number;
  /** tileCount * sampleSize^2 RGBA bytes. Omitted when `tileLab` is cached. */
  samples?: Uint8Array;
  /** tileCount * 3 Lab values, from the tile-average cache. */
  tileLab?: Float32Array;
  /** Nearest-neighbour candidates considered per cell before penalties. */
  candidates: number;
  /** Hard cap on how often one tile may be used. 0 = unlimited. */
  maxReuse: number;
  /** Squared-Lab penalty added per previous use of a tile. */
  reusePenalty: number;
  /** Cell radius searched for an existing copy of a candidate tile. */
  neighborRadius: number;
  /** Squared-Lab penalty when a candidate already appears in that radius. */
  neighborPenalty: number;
};

export type MatchResult = {
  assignment: Int32Array;
  tileLab: Float32Array;
};
