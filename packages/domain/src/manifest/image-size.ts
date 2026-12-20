// The size images are made at: about 25% larger than the frame, in multiples of 16, so motion never
// reaches an edge (docs/research/motion.md).

/**
 * Images are made about 25% larger than the frame, in multiples of 16, so motion never reaches
 * an edge or needs upscaling past the image (docs/research/motion.md).
 */
export const IMAGE_SIZE = { width: 1344, height: 2400 } as const;
