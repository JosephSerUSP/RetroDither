import { CONSTANTS } from './constants.js';
import { PALETTES } from './palettes.js';
import { ColorUtils } from './utils.js';
import { DitherStrategies } from './dither.js';

/**
 * Handles image loading, processing, and pixel manipulation.
 */
export class ImageProcessor {
    /**
     * Creates an instance of ImageProcessor.
     */
    constructor() {
        this.srcCanvas = document.createElement('canvas');
        this.srcCtx = this.srcCanvas.getContext('2d');
        this.width = 0;
        this.height = 0;

        // Generate Blue Noise Texture (Approximation using White Noise for now)
        this.blueNoise = new Float32Array(64 * 64);
        for(let i=0; i<64*64; i++) {
            this.blueNoise[i] = Math.random();
        }
    }

    /**
     * Loads an image into the processor's source canvas.
     * @param {HTMLImageElement} img - The source image element.
     */
    loadImage(img) {
        this.width = img.width;
        this.height = img.height;
        this.srcCanvas.width = this.width;
        this.srcCanvas.height = this.height;
        this.srcCtx.drawImage(img, 0, 0);
    }

    /**
     * Finds the closest matching color in a palette.
     * @param {number} r - Red component.
     * @param {number} g - Green component.
     * @param {number} b - Blue component.
     * @param {number[][]} palette - Array of available colors.
     * @param {boolean} useRedmean - Whether to use Redmean distance (true) or Euclidean (false).
     * @param {Map} cache - Cache for color lookups.
     * @returns {number[]} The closest matching color [r, g, b].
     */
    findClosest(r, g, b, palette, useRedmean, cache) {
        const ri = Math.round(r), gi = Math.round(g), bi = Math.round(b);
        const key = (ri << 16) | (gi << 8) | bi;
        if (cache.has(key)) return cache.get(key);
        let minD = Infinity, best = palette[0], target = [r, g, b];
        for(let i = 0; i < palette.length; i++) {
            const d = useRedmean ? ColorUtils.distRedmean(target, palette[i]) : ColorUtils.distEuclidean(target, palette[i]);
            if(d < minD) { minD = d; best = palette[i]; if(d === 0) break; }
        }
        cache.set(key, best);
        return best;
    }

    /**
     * Processes the loaded image with the given options.
     * Uses a generator to allow non-blocking processing (chunking).
     * @param {Object} options - Processing configuration (resolution, palette, dithering, etc.).
     * @param {function} onProgress - Callback for progress updates (0-1).
     * @param {function} onComplete - Callback with the final ImageData.
     */
    async process(options, onProgress, onComplete) {
        const { targetWidth, contrast, brightness, saturation, ditherType1, ditherType2, ditherMix, ditherAmt, paletteId, axis1, axis2, axis3, useRedmean } = options;
        const scale = targetWidth / this.width;
        const targetHeight = Math.floor(this.height * scale);

        const workCanvas = document.createElement('canvas');
        workCanvas.width = targetWidth;
        workCanvas.height = targetHeight;
        const ctx = workCanvas.getContext('2d');

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this.srcCanvas, 0, 0, targetWidth, targetHeight);

        let idata = ctx.getImageData(0, 0, targetWidth, targetHeight);
        let data = idata.data;
        const len = data.length;
        const bVal = brightness;
        const cFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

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

        const dAmt = ditherAmt / 100, mix = ditherMix / 100, w = targetWidth, h = targetHeight;
        const spatialCache = new Map();
        const strategy1 = DitherStrategies[ditherType1] || DitherStrategies['none'];
        const strategy2 = DitherStrategies[ditherType2] || DitherStrategies['none'];

        const isBayer1 = ditherType1.startsWith('bayer');
        const isBayer2 = ditherType2.startsWith('bayer');
        const isBlue1 = ditherType1 === 'bluenoise';
        const isBlue2 = ditherType2 === 'bluenoise';
        const isOrdered1 = isBayer1 || isBlue1;
        const isOrdered2 = isBayer2 || isBlue2;

        const processChunk = function* () {
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const idx = (y * w + x) * 4;
                    let r = data[idx], g = data[idx+1], b = data[idx+2];

                    let offset = 0;
                    if (isOrdered1 || isOrdered2) {
                        let val1 = 0;
                        if (isOrdered1) {
                            if (isBayer1) {
                                const m = (ditherType1 === 'bayer8') ? CONSTANTS.BAYER8 : CONSTANTS.BAYER4;
                                const dim = m.length;
                                val1 = ((m[y%dim][x%dim] / (dim*dim)) - 0.5) * 64;
                            } else {
                                // Blue Noise
                                val1 = (this.blueNoise[(y%64)*64 + (x%64)] - 0.5) * 64;
                            }
                        }

                        let val2 = 0;
                        if (isOrdered2) {
                            if (isBayer2) {
                                const m = (ditherType2 === 'bayer8') ? CONSTANTS.BAYER8 : CONSTANTS.BAYER4;
                                const dim = m.length;
                                val2 = ((m[y%dim][x%dim] / (dim*dim)) - 0.5) * 64;
                            } else {
                                // Blue Noise
                                val2 = (this.blueNoise[(y%64)*64 + (x%64)] - 0.5) * 64;
                            }
                        }

                        if(isOrdered1 && !isOrdered2) offset = val1 * (1-mix);
                        else if(!isOrdered1 && isOrdered2) offset = val2 * mix;
                        else offset = val1 * (1-mix) + val2 * mix;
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
                    } else { finalColor = this.findClosest(dR, dG, dB, palette, useRedmean, spatialCache); }

                    data[idx] = finalColor[0]; data[idx+1] = finalColor[1]; data[idx+2] = finalColor[2];
                    const er = (r - dOffset - finalColor[0]) * dAmt, eg = (g - dOffset - finalColor[1]) * dAmt, eb = (b - dOffset - finalColor[2]) * dAmt;

                    if(!isOrdered1) strategy1(data, idx, w, h, er, eg, eb, 1 - mix);
                    if(!isOrdered2) strategy2(data, idx, w, h, er, eg, eb, mix);
                }
                if (y % 10 === 0) yield (y / h);
            }
        }.bind(this);

        const iterator = processChunk();
        const runLoop = () => {
            const start = performance.now();
            let res = iterator.next();
            while(!res.done && performance.now() - start < 12) res = iterator.next();
            if (res.done) onComplete(idata);
            else { onProgress(res.value); requestAnimationFrame(runLoop); }
        };
        runLoop();
    }
}
