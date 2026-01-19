import { CONSTANTS } from './constants.js';
import { ColorUtils } from './color_utils.js';
import { PALETTES } from './palettes.js';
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
     * Offloads heavy lifting to a Web Worker.
     * @param {Object} options - Processing configuration (resolution, palette, dithering, etc.).
     * @param {function} onProgress - Callback for progress updates (0-1).
     * @param {function} onComplete - Callback with the final ImageData.
     */
    async process(options, onProgress, onComplete) {
        const { targetWidth } = options;
        const scale = targetWidth / this.width;
        const targetHeight = Math.floor(this.height * scale);

        const workCanvas = document.createElement('canvas');
        workCanvas.width = targetWidth;
        workCanvas.height = targetHeight;
        const ctx = workCanvas.getContext('2d');

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this.srcCanvas, 0, 0, targetWidth, targetHeight);

        const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);

        if (!this.worker) {
            this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        }

        this.worker.onmessage = (e) => {
            const { type, value, imageData: resultData } = e.data;
            if (type === 'progress') {
                onProgress(value);
            } else if (type === 'complete') {
                onComplete(resultData);
            }
        };

        this.worker.postMessage({
            imageData,
            options,
            width: targetWidth,
            height: targetHeight
        }, [imageData.data.buffer]);
    }
}
