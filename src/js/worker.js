import { CONSTANTS } from './constants.js';
import { ColorUtils } from './color_utils.js';
import { PALETTES, generateVGA } from './palettes.js';
import { DitherStrategies } from './dither.js';

self.onmessage = async (e) => {
    const { imageData, options, width, height } = e.data;
    const { contrast, brightness, saturation, ditherType1, ditherType2, ditherMix, ditherAmt, paletteId, axis1, axis2, axis3, useRedmean } = options;

    let data = imageData.data;
    const len = data.length;
    const bVal = brightness;
    const cFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

    // 1. Color Adjustment (Contrast, Brightness, Saturation)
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

    // 2. Palette Resolution
    let palette;
    let isMathMode = paletteId.startsWith('math_');
    if (!isMathMode) {
        if (paletteId.startsWith('auto')) {
            const count = parseInt(paletteId.replace('auto',''));
            if(count === 8) palette = PALETTES.cga1.concat(PALETTES.cga2);
            else if(count === 32) palette = PALETTES.vga.slice(0, 32);
            else palette = PALETTES.ega;
        } else { palette = PALETTES[paletteId] || PALETTES.vga; }
    }

    // 3. Dithering Loop
    const dAmt = ditherAmt / 100, mix = ditherMix / 100, w = width, h = height;
    const spatialCache = new Map();
    const strategy1 = DitherStrategies[ditherType1] || DitherStrategies['none'];
    const strategy2 = DitherStrategies[ditherType2] || DitherStrategies['none'];
    const isBayer1 = ditherType1.startsWith('bayer');
    const isBayer2 = ditherType2.startsWith('bayer');
    const isBlueNoise1 = ditherType1 === 'bluenoise';
    const isBlueNoise2 = ditherType2 === 'bluenoise';

    // Simple 64x64 White Noise Generation for "Blue Noise" placeholder
    // Real Blue Noise requires precomputed textures or complex generation.
    // This provides a high-frequency noise alternative to Bayer.
    let blueNoise = null;
    if (isBlueNoise1 || isBlueNoise2) {
        blueNoise = new Float32Array(64 * 64);
        for(let i=0; i<blueNoise.length; i++) blueNoise[i] = Math.random();
    }

    // Helper function for finding closest color
    const findClosest = (r, g, b, pal, useRm, cache) => {
        const ri = Math.round(r), gi = Math.round(g), bi = Math.round(b);
        const key = (ri << 16) | (gi << 8) | bi;
        if (cache.has(key)) return cache.get(key);
        let minD = Infinity, best = pal[0], target = [r, g, b];
        for(let i = 0; i < pal.length; i++) {
            const d = useRm ? ColorUtils.distRedmean(target, pal[i]) : ColorUtils.distEuclidean(target, pal[i]);
            if(d < minD) { minD = d; best = pal[i]; if(d === 0) break; }
        }
        cache.set(key, best);
        return best;
    };

    const totalPixels = w * h;
    let processedPixels = 0;

    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            let r = data[idx], g = data[idx+1], b = data[idx+2];
            let offset = 0;
            if (isBayer1 || isBayer2) {
                const m = (ditherType1 === 'bayer8' || ditherType2 === 'bayer8') ? CONSTANTS.BAYER8 : CONSTANTS.BAYER4;
                const dim = m.length;
                const th = m[y%dim][x%dim];
                const bayVal = ((th / (dim*dim)) - 0.5) * 64;
                if(isBayer1 && !isBayer2) offset = bayVal * (1-mix);
                else if(!isBayer1 && isBayer2) offset = bayVal * mix;
                else offset = bayVal;
            }
            if (isBlueNoise1 || isBlueNoise2) {
                const bnVal = (blueNoise[(y%64)*64 + (x%64)] - 0.5) * 64;
                let bnOffset = 0;
                if (isBlueNoise1 && !isBlueNoise2) bnOffset = bnVal * (1-mix);
                else if (!isBlueNoise1 && isBlueNoise2) bnOffset = bnVal * mix;
                else bnOffset = bnVal;

                // Add to existing offset if mixed with bayer (though UI prevents picking same slot?)
                // Actually the logic implies ordered dither is handled here.
                // If both are ordered (Bayer + BlueNoise), we sum them or mix them.
                // The current logic `offset = ...` overwrites.
                // Let's refine mixing logic for ordered dithers.
                if (isBayer1 && isBlueNoise2) {
                    // Bayer is A, Blue is B.
                    // offset (Bayer) is already calculated above as `bayVal * (1-mix)`
                    // We add Blue * mix
                    offset += bnVal * mix;
                } else if (isBlueNoise1 && isBayer2) {
                    // Blue is A, Bayer is B.
                    // Bayer calculation above would set offset = bayVal * mix.
                    // We need Blue * (1-mix)
                    // But wait, the bayer block above runs if `isBayer1 || isBayer2`.
                    // If `isBlueNoise1` is true, `isBayer1` is false.
                    // So if A=Blue, B=Bayer:
                    // Bayer block: `isBayer2` is true. `!isBayer1 && isBayer2` -> `offset = bayVal * mix`.
                    // Now we add Blue * (1-mix).
                    offset += bnVal * (1-mix);
                } else if (isBlueNoise1 && isBlueNoise2) {
                     offset = bnVal; // Both blue noise, just full blue noise.
                } else if (isBlueNoise1 && !isBayer2) {
                     // A=Blue, B=None/ErrDiff.
                     // Bayer block didn't run or didn't set offset for A.
                     // If B is error diffusion, mix controls that separately.
                     // But here 'mix' slider is for "Algo A vs Algo B".
                     // For ordered dither, 'mix' usually blends the thresholding?
                     // Or does 'mix' blend between Ordered and Error Diffusion?
                     // In the original code: `if(isBayer1 && !isBayer2) offset = bayVal * (1-mix);`
                     // This implies if A is Bayer and B is ErrorDiff, the Bayer strength is scaled by (1-mix)?
                     // And ErrorDiff strength is scaled by mix in `strategy2(... mix)`.
                     // Yes.
                     offset += bnVal * (1-mix);
                } else if (!isBayer1 && isBlueNoise2) {
                     // A=None/ErrDiff, B=Blue.
                     offset += bnVal * mix;
                }
            }
            const dOffset = offset * dAmt;
            let dR = r + dOffset, dG = g + dOffset, dB = b + dOffset;
            let finalColor;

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
            } else { finalColor = findClosest(dR, dG, dB, palette, useRedmean, spatialCache); }

            data[idx] = finalColor[0]; data[idx+1] = finalColor[1]; data[idx+2] = finalColor[2];
            const er = (r - dOffset - finalColor[0]) * dAmt, eg = (g - dOffset - finalColor[1]) * dAmt, eb = (b - dOffset - finalColor[2]) * dAmt;
            if(!isBayer1) strategy1(data, idx, w, h, er, eg, eb, 1 - mix);
            if(!isBayer2) strategy2(data, idx, w, h, er, eg, eb, mix);

            processedPixels++;
        }
        if (y % 10 === 0) self.postMessage({ type: 'progress', value: processedPixels / totalPixels });
    }

    self.postMessage({ type: 'complete', imageData: imageData }, [imageData.data.buffer]);
};
