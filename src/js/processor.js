import { PALETTES } from './palettes.js';

/**
 * Handles image loading, processing, and pixel manipulation using a Web Worker.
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

        this.worker = new Worker('src/js/worker.js', { type: 'module' });
        this.worker.onmessage = this.handleWorkerMessage.bind(this);

        this.currentCallbacks = null;
    }

    handleWorkerMessage(e) {
        if (!this.currentCallbacks) return;

        const { type, value, imageData } = e.data;

        if (type === 'progress') {
            if (this.currentCallbacks.onProgress) this.currentCallbacks.onProgress(value);
        } else if (type === 'complete') {
            if (this.currentCallbacks.onComplete) this.currentCallbacks.onComplete(imageData);
            this.currentCallbacks = null;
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
     * Processes the loaded image with the given options.
     * @param {Object} options - Processing configuration.
     * @param {function} onProgress - Callback for progress updates (0-1).
     * @param {function} onComplete - Callback with the final ImageData.
     */
    process(options, onProgress, onComplete) {
        // Cancel previous if any (though App usually prevents this)
        this.currentCallbacks = { onProgress, onComplete };

        const { targetWidth, paletteId } = options;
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

        // Prepare options for worker
        const workerOptions = { ...options };

        // Pass palette data if it might be custom or dynamic
        // The worker has static PALETTES, but custom ones added at runtime won't be there.
        if (!paletteId.startsWith('math_') && !paletteId.startsWith('auto')) {
            if (PALETTES[paletteId]) {
                workerOptions.customPalette = PALETTES[paletteId];
            }
        }

        // Send to worker
        // We transfer the buffer for performance
        this.worker.postMessage({
            imageData: imageData,
            options: workerOptions
        }, [imageData.data.buffer]);
    }
}
