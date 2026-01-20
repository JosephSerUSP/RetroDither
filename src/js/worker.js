import { CONSTANTS } from './constants.js';
import { ColorUtils } from './color_utils.js';
import { PALETTES } from './palettes.js';
import { DitherStrategies } from './dither.js';

/*
 * Web Worker for heavy image processing.
 * Handles pixel manipulation, color reduction, and dithering.
 */

// Cache for color lookups to speed up processing
const spatialCache = new Map();

// Blue Noise Texture (lazy init)
let blueNoiseTexture = null;

function getBlueNoiseValue(x, y) {
    if (!blueNoiseTexture) {
        // Generate approximate blue noise (currently white noise as placeholder per spec)
        // Memory says: "The 'Blue Noise' dithering algorithm is generated lazily at runtime within the Web Worker using a generated noise texture (currently approximated with white noise) of 64x64 size."
        blueNoiseTexture = new Uint8Array(64 * 64);
        for(let i=0; i<64*64; i++) {
            blueNoiseTexture[i] = Math.floor(Math.random() * 256);
        }
    }
    return blueNoiseTexture[(y % 64) * 64 + (x % 64)];
}

/**
 * Finds the closest matching color in a palette.
 * @param {number} r - Red component.
 * @param {number} g - Green component.
 * @param {number} b - Blue component.
 * @param {number[][]} palette - Array of available colors.
 * @param {boolean} useRedmean - Whether to use Redmean distance (true) or Euclidean (false).
 * @returns {number[]} The closest matching color [r, g, b].
 */
function findClosest(r, g, b, palette, useRedmean) {
    const ri = Math.round(r), gi = Math.round(g), bi = Math.round(b);
    const key = (ri << 16) | (gi << 8) | bi;
    if (spatialCache.has(key)) return spatialCache.get(key);
    let minD = Infinity, best = palette[0], target = [r, g, b];
    for(let i = 0; i < palette.length; i++) {
        const d = useRedmean ? ColorUtils.distRedmean(target, palette[i]) : ColorUtils.distEuclidean(target, palette[i]);
        if(d < minD) { minD = d; best = palette[i]; if(d === 0) break; }
    }
    spatialCache.set(key, best);
    return best;
}

self.onmessage = function(e) {
    const {
        imageData,
        width,
        height,
        contrast,
        brightness,
        saturation,
        ditherType1,
        ditherType2,
        ditherMix,
        ditherAmt,
        paletteId,
        axis1,
        axis2,
        axis3,
        useRedmean,
        customPalette
    } = e.data;

    const data = new Uint8ClampedArray(imageData); // Copy view
    const len = data.length;
    const bVal = brightness;
    const cFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

    // 1. Color Adjustment Pass
    for (let i = 0; i < len; i += 4) {
        let r = data[i], g = data[i+1], b = data[i+2];
        r = cFactor * (r - 128) + 128 + bVal;
        g = cFactor * (g - 128) + 128 + bVal;
        b = cFactor * (b - 128) + 128 + bVal;
        if (saturation !== 100) {
            const gray = CONSTANTS.LUMA_R * r + CONSTANTS.LUMA_G * g + CONSTANTS.LUMA_B * b;
            const sVal = saturation / 100;
            r = gray + (r - gray) * sVal;
            g = gray + (g - gray) * sVal;
            b = gray + (b - gray) * sVal;
        }
        data[i] = Math.max(0, Math.min(255, r));
        data[i+1] = Math.max(0, Math.min(255, g));
        data[i+2] = Math.max(0, Math.min(255, b));
    }

    // 2. Prepare Palette
    let palette;
    let isMathMode = paletteId.startsWith('math_');
    if (!isMathMode) {
        if (customPalette) {
            palette = customPalette;
        } else if (paletteId.startsWith('auto')) {
            // These should be pre-resolved in main thread or passed in,
            // but for now we rely on the passed PALETTES (if we could import them? yes we can).
            // However, auto palettes are dynamic.
            // Wait, the main thread logic for 'auto' was static lookup in PALETTES
            // except for the slicing.
            // Let's assume standard PALETTES are available via import.
            const count = parseInt(paletteId.replace('auto',''));
            if(count === 8) palette = PALETTES.cga1.concat(PALETTES.cga2);
            else if(count === 32) palette = PALETTES.vga.slice(0, 32);
            else palette = PALETTES.ega;
        } else {
            palette = PALETTES[paletteId] || PALETTES.vga;
        }
    }

    // Clear cache for new frame
    spatialCache.clear();

    const dAmt = ditherAmt / 100, mix = ditherMix / 100;
    const strategy1 = DitherStrategies[ditherType1] || DitherStrategies['none'];
    const strategy2 = DitherStrategies[ditherType2] || DitherStrategies['none'];
    const isBayer1 = ditherType1.startsWith('bayer');
    const isBayer2 = ditherType2.startsWith('bayer');
    const isBlueNoise1 = ditherType1 === 'bluenoise';
    const isBlueNoise2 = ditherType2 === 'bluenoise';

    // 3. Dither & Quantize Loop
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            let r = data[idx], g = data[idx+1], b = data[idx+2];

            // Calculate Dither Offset (Ordered / Blue Noise)
            let offset = 0;
            const useOrdered = isBayer1 || isBayer2 || isBlueNoise1 || isBlueNoise2;

            if (useOrdered) {
                let orderedVal = 0;

                // Helper to get ordered value for a specific type
                const getOrdered = (type) => {
                    if (type === 'bluenoise') {
                        return (getBlueNoiseValue(x, y) - 128) / 4; // Scale approx to -32..32 range like bayer
                    } else if (type.startsWith('bayer')) {
                        const m = (type === 'bayer8') ? CONSTANTS.BAYER8 : CONSTANTS.BAYER4;
                        const dim = m.length;
                        const th = m[y%dim][x%dim];
                        return ((th / (dim*dim)) - 0.5) * 64;
                    }
                    return 0;
                };

                const val1 = getOrdered(ditherType1);
                const val2 = getOrdered(ditherType2);

                if ((isBayer1 || isBlueNoise1) && !(isBayer2 || isBlueNoise2)) {
                    // Only 1 is ordered
                    orderedVal = val1 * (1 - mix);
                } else if (!(isBayer1 || isBlueNoise1) && (isBayer2 || isBlueNoise2)) {
                    // Only 2 is ordered
                    orderedVal = val2 * mix;
                } else {
                    // Both are ordered (blend them?)
                    // The original logic was: if(isBayer1 && !isBayer2) offset = bayVal * (1-mix)
                    // It seemed to assume if both are bayer, we just take bayVal (which one? code said "else offset = bayVal").
                    // But wait, the original code had:
                    // const m = (ditherType1 === 'bayer8' || ditherType2 === 'bayer8') ? CONSTANTS.BAYER8 : CONSTANTS.BAYER4;
                    // It picked one matrix.
                    // Let's improve this to blend properly if both are selected.
                    orderedVal = val1 * (1 - mix) + val2 * mix;
                }
                offset = orderedVal;
            }
            const dOffset = offset * dAmt;
            let dR = r + dOffset, dG = g + dOffset, dB = b + dOffset;
            let finalColor;

            // Quantize
            if (isMathMode) {
                dR = Math.max(0, Math.min(255, dR)); dG = Math.max(0, Math.min(255, dG)); dB = Math.max(0, Math.min(255, dB));
                if (paletteId === 'math_dynamic_xy') {
                    const qs = axis1, quantBias = (axis2 / 256) * 100;
                    let rSteps = qs, gSteps = qs, bSteps = Math.max(2, qs / 2);
                    if (quantBias < 50) { rSteps = Math.max(2, Math.floor(qs * (quantBias/50))); bSteps = Math.max(2, qs - rSteps + 2); }
                    else { gSteps = Math.max(2, Math.floor(qs * ((100-quantBias)/50))); bSteps = Math.max(2, qs - gSteps + 2); }
                    finalColor = [ColorUtils.quantizeVal(dR, rSteps), ColorUtils.quantizeVal(dG, gSteps), ColorUtils.quantizeVal(dB, bSteps)];
                }
                else if (paletteId === 'math_rgb_split') finalColor = [ColorUtils.quantizeVal(dR, axis1), ColorUtils.quantizeVal(dG, axis2), ColorUtils.quantizeVal(dB, axis3)];
                else if (paletteId === 'math_luma_chroma') {
                    const yiq = ColorUtils.rgbToYiq(dR, dG, dB);
                    let qY = ColorUtils.quantizeVal(yiq[0], axis1);
                    const qSteps = axis2, stepSize = 300 / qSteps;
                    let qI = Math.round(yiq[1] / stepSize) * stepSize, qQ = Math.round(yiq[2] / stepSize) * stepSize;
                    finalColor = ColorUtils.yiqToRgb(qY, qI, qQ);
                }
                else if (paletteId === 'math_bitcrush') {
                        const bright = (dR+dG+dB)/3;
                        finalColor = bright < axis2 ? [0,0,0] : [ColorUtils.quantizeVal(dR, axis1), ColorUtils.quantizeVal(dG, axis1), ColorUtils.quantizeVal(dB, axis1)];
                }
                else if (paletteId === 'math_quant_rgb') finalColor = [ColorUtils.quantizeVal(dR, axis1), ColorUtils.quantizeVal(dG, axis1), ColorUtils.quantizeVal(dB, axis1)];
                else if (paletteId === 'math_quant_hsv') {
                    const hsv = ColorUtils.rgbToHsv(dR, dG, dB);
                    hsv[0] = Math.floor(hsv[0] * axis1) / axis1; hsv[1] = Math.floor(hsv[1] * axis1) / axis1; hsv[2] = Math.floor(hsv[2] * axis1) / axis1;
                    finalColor = ColorUtils.hsvToRgb(hsv[0], hsv[1], hsv[2]);
                }
            } else {
                finalColor = findClosest(dR, dG, dB, palette, useRedmean);
            }

            data[idx] = finalColor[0]; data[idx+1] = finalColor[1]; data[idx+2] = finalColor[2];

            // Error Diffusion
            const er = (r - dOffset - finalColor[0]) * dAmt;
            const eg = (g - dOffset - finalColor[1]) * dAmt;
            const eb = (b - dOffset - finalColor[2]) * dAmt;

            if(!isBayer1 && !isBlueNoise1) strategy1(data, idx, width, height, er, eg, eb, 1 - mix);
            if(!isBayer2 && !isBlueNoise2) strategy2(data, idx, width, height, er, eg, eb, mix);
        }
        // Report progress every 10 rows (approx)
        if (y % 10 === 0) postMessage({ type: 'progress', value: y / height });
    }

    postMessage({ type: 'complete', imageData: data.buffer }, [data.buffer]);
};
