import { ColorUtils } from './color_utils.js';
import { CONSTANTS } from './constants.js';
import { PALETTES } from './palettes.js';

/**
 * Handles image loading, processing, and pixel manipulation.
 * Wraps the Web Worker for performance.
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

        // Initialize Web Worker
        this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        this.worker.onmessage = this.handleWorkerMessage.bind(this);

        this.currentCallbacks = null;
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

    handleWorkerMessage(e) {
        if (!this.currentCallbacks) return;
        const { type, value, imageData } = e.data;
        if (type === 'progress') {
            this.currentCallbacks.onProgress(value);
        } else if (type === 'complete') {
            // Reconstruct ImageData
            const arr = new Uint8ClampedArray(imageData);
            const w = this.currentCallbacks.width;
            const h = this.currentCallbacks.height;
            const idata = new ImageData(arr, w, h);
            this.currentCallbacks.onComplete(idata);
            this.currentCallbacks = null;
        }
    }

    /**
     * Processes the loaded image with the given options.
     * Offloads to Web Worker.
     * @param {Object} options - Processing configuration (resolution, palette, dithering, etc.).
     * @param {function} onProgress - Callback for progress updates (0-1).
     * @param {function} onComplete - Callback with the final ImageData.
     */
    process(options, onProgress, onComplete) {
        if (this.currentCallbacks) {
            // Cancel previous? Or just ignore/overwrite?
            // A simple implementation might be to just overwrite callbacks
            // effectively "orphaning" the previous worker task result
        }

        const { targetWidth, paletteId } = options;
        const scale = targetWidth / this.width;
        const targetHeight = Math.floor(this.height * scale);

        // Prepare Source Data
        const workCanvas = document.createElement('canvas');
        workCanvas.width = targetWidth;
        workCanvas.height = targetHeight;
        const ctx = workCanvas.getContext('2d');

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this.srcCanvas, 0, 0, targetWidth, targetHeight);

        const idata = ctx.getImageData(0, 0, targetWidth, targetHeight);
        const buffer = idata.data.buffer; // Transferable

        this.currentCallbacks = { onProgress, onComplete, width: targetWidth, height: targetHeight };

        // Handle custom palette transfer if necessary
        let customPalette = null;
        if (paletteId.startsWith('custom_') && PALETTES[paletteId]) {
            customPalette = PALETTES[paletteId];
        }

        const message = {
            imageData: buffer,
            width: targetWidth,
            height: targetHeight,
            ...options,
            customPalette
        };

        this.worker.postMessage(message, [buffer]);
    }
}
