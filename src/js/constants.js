/**
 * Global constants used throughout the application.
 * @constant
 * @type {Object}
 * @property {number} LUMA_R - Red coefficient for luma calculation.
 * @property {number} LUMA_G - Green coefficient for luma calculation.
 * @property {number} LUMA_B - Blue coefficient for luma calculation.
 * @property {number[]} RESOLUTION_STOPS - Pre-calculated resolution stops.
 * @property {number[][]} BAYER2 - 2x2 Bayer matrix for ordered dithering.
 * @property {number[][]} BAYER4 - 4x4 Bayer matrix for ordered dithering.
 * @property {number[][]} BAYER8 - 8x8 Bayer matrix for ordered dithering.
 */
export const CONSTANTS = {
    LUMA_R: 0.299,
    LUMA_G: 0.587,
    LUMA_B: 0.114,
    RESOLUTION_STOPS: Array.from({length: 20}, (_, i) => (i + 1) * 32),
    BAYER2: [[0, 2], [3, 1]],
    BAYER4: [[0, 8, 2, 10],[12, 4, 14, 6],[3, 11, 1, 9],[15, 7, 13, 5]],
    BAYER8: [
        [ 0, 48, 12, 60,  3, 51, 15, 63],
        [32, 16, 44, 28, 35, 19, 47, 31],
        [ 8, 56,  4, 52, 11, 59,  7, 55],
        [40, 24, 36, 20, 43, 27, 39, 23],
        [ 2, 50, 14, 62,  1, 49, 13, 61],
        [34, 18, 46, 30, 33, 17, 45, 29],
        [10, 58,  6, 54,  9, 57,  5, 53],
        [42, 26, 38, 22, 41, 25, 37, 21]
    ]
};
