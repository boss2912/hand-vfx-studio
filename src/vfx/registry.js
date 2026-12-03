import { fingerFluidEffect } from './effects/fingerFluid.js';
import { asciiArtEffect } from './effects/asciiArt.js';
import { waveDistortionEffect } from './effects/waveDistortion.js';
import { handQuadPixelateEffect } from './effects/handQuadPixelate.js';

/**
 * Ordered list of VFX modules shown on the right rail.
 * Adding a new VFX requires only creating its module and appending it here.
 */
export const VFX_REGISTRY = [
  fingerFluidEffect,
  asciiArtEffect,
  waveDistortionEffect,
  handQuadPixelateEffect,
];
