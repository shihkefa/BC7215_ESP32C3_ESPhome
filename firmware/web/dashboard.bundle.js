/*
 * QR Code generator library (compiled from TypeScript)
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 */
"use strict";
var qrcodegen;
(function (qrcodegen) {
    /*---- QR Code symbol class ----*/
    /*
     * A QR Code symbol, which is a type of two-dimension barcode.
     * Invented by Denso Wave and described in the ISO/IEC 18004 standard.
     * Instances of this class represent an immutable square grid of dark and light cells.
     * The class provides static factory functions to create a QR Code from text or binary data.
     * The class covers the QR Code Model 2 specification, supporting all versions (sizes)
     * from 1 to 40, all 4 error correction levels, and 4 character encoding modes.
     *
     * Ways to create a QR Code object:
     * - High level: Take the payload data and call QrCode.encodeText() or QrCode.encodeBinary().
     * - Mid level: Custom-make the list of segments and call QrCode.encodeSegments().
     * - Low level: Custom-make the array of data codeword bytes (including
     *   segment headers and final padding, excluding error correction codewords),
     *   supply the appropriate version number, and call the QrCode() constructor.
     * (Note that all ways require supplying the desired error correction level.)
     */
    class QrCode {
        /*-- Constructor (low level) and fields --*/
        // Creates a new QR Code with the given version number,
        // error correction level, data codeword bytes, and mask number.
        // This is a low-level API that most users should not use directly.
        // A mid-level API is the encodeSegments() function.
        constructor(
        // The version number of this QR Code, which is between 1 and 40 (inclusive).
        // This determines the size of this barcode.
        version, 
        // The error correction level used in this QR Code.
        errorCorrectionLevel, dataCodewords, msk) {
            this.version = version;
            this.errorCorrectionLevel = errorCorrectionLevel;
            // The modules of this QR Code (false = light, true = dark).
            // Immutable after constructor finishes. Accessed through getModule().
            this.modules = [];
            // Indicates function modules that are not subjected to masking. Discarded when constructor finishes.
            this.isFunction = [];
            // Check scalar arguments
            if (version < QrCode.MIN_VERSION || version > QrCode.MAX_VERSION)
                throw new RangeError("Version value out of range");
            if (msk < -1 || msk > 7)
                throw new RangeError("Mask value out of range");
            this.size = version * 4 + 17;
            // Initialize both grids to be size*size arrays of Boolean false
            let row = [];
            for (let i = 0; i < this.size; i++)
                row.push(false);
            for (let i = 0; i < this.size; i++) {
                this.modules.push(row.slice()); // Initially all light
                this.isFunction.push(row.slice());
            }
            // Compute ECC, draw modules
            this.drawFunctionPatterns();
            const allCodewords = this.addEccAndInterleave(dataCodewords);
            this.drawCodewords(allCodewords);
            // Do masking
            if (msk == -1) { // Automatically choose best mask
                let minPenalty = 1000000000;
                for (let i = 0; i < 8; i++) {
                    this.applyMask(i);
                    this.drawFormatBits(i);
                    const penalty = this.getPenaltyScore();
                    if (penalty < minPenalty) {
                        msk = i;
                        minPenalty = penalty;
                    }
                    this.applyMask(i); // Undoes the mask due to XOR
                }
            }
            assert(0 <= msk && msk <= 7);
            this.mask = msk;
            this.applyMask(msk); // Apply the final choice of mask
            this.drawFormatBits(msk); // Overwrite old format bits
            this.isFunction = [];
        }
        /*-- Static factory functions (high level) --*/
        // Returns a QR Code representing the given Unicode text string at the given error correction level.
        // As a conservative upper bound, this function is guaranteed to succeed for strings that have 738 or fewer
        // Unicode code points (not UTF-16 code units) if the low error correction level is used. The smallest possible
        // QR Code version is automatically chosen for the output. The ECC level of the result may be higher than the
        // ecl argument if it can be done without increasing the version.
        static encodeText(text, ecl) {
            const segs = qrcodegen.QrSegment.makeSegments(text);
            return QrCode.encodeSegments(segs, ecl);
        }
        // Returns a QR Code representing the given binary data at the given error correction level.
        // This function always encodes using the binary segment mode, not any text mode. The maximum number of
        // bytes allowed is 2953. The smallest possible QR Code version is automatically chosen for the output.
        // The ECC level of the result may be higher than the ecl argument if it can be done without increasing the version.
        static encodeBinary(data, ecl) {
            const seg = qrcodegen.QrSegment.makeBytes(data);
            return QrCode.encodeSegments([seg], ecl);
        }
        /*-- Static factory functions (mid level) --*/
        // Returns a QR Code representing the given segments with the given encoding parameters.
        // The smallest possible QR Code version within the given range is automatically
        // chosen for the output. Iff boostEcl is true, then the ECC level of the result
        // may be higher than the ecl argument if it can be done without increasing the
        // version. The mask number is either between 0 to 7 (inclusive) to force that
        // mask, or -1 to automatically choose an appropriate mask (which may be slow).
        // This function allows the user to create a custom sequence of segments that switches
        // between modes (such as alphanumeric and byte) to encode text in less space.
        // This is a mid-level API; the high-level API is encodeText() and encodeBinary().
        static encodeSegments(segs, ecl, minVersion = 1, maxVersion = 40, mask = -1, boostEcl = true) {
            if (!(QrCode.MIN_VERSION <= minVersion && minVersion <= maxVersion && maxVersion <= QrCode.MAX_VERSION)
                || mask < -1 || mask > 7)
                throw new RangeError("Invalid value");
            // Find the minimal version number to use
            let version;
            let dataUsedBits;
            for (version = minVersion;; version++) {
                const dataCapacityBits = QrCode.getNumDataCodewords(version, ecl) * 8; // Number of data bits available
                const usedBits = QrSegment.getTotalBits(segs, version);
                if (usedBits <= dataCapacityBits) {
                    dataUsedBits = usedBits;
                    break; // This version number is found to be suitable
                }
                if (version >= maxVersion) // All versions in the range could not fit the given data
                    throw new RangeError("Data too long");
            }
            // Increase the error correction level while the data still fits in the current version number
            for (const newEcl of [QrCode.Ecc.MEDIUM, QrCode.Ecc.QUARTILE, QrCode.Ecc.HIGH]) { // From low to high
                if (boostEcl && dataUsedBits <= QrCode.getNumDataCodewords(version, newEcl) * 8)
                    ecl = newEcl;
            }
            // Concatenate all segments to create the data bit string
            let bb = [];
            for (const seg of segs) {
                appendBits(seg.mode.modeBits, 4, bb);
                appendBits(seg.numChars, seg.mode.numCharCountBits(version), bb);
                for (const b of seg.getData())
                    bb.push(b);
            }
            assert(bb.length == dataUsedBits);
            // Add terminator and pad up to a byte if applicable
            const dataCapacityBits = QrCode.getNumDataCodewords(version, ecl) * 8;
            assert(bb.length <= dataCapacityBits);
            appendBits(0, Math.min(4, dataCapacityBits - bb.length), bb);
            appendBits(0, (8 - bb.length % 8) % 8, bb);
            assert(bb.length % 8 == 0);
            // Pad with alternating bytes until data capacity is reached
            for (let padByte = 0xEC; bb.length < dataCapacityBits; padByte ^= 0xEC ^ 0x11)
                appendBits(padByte, 8, bb);
            // Pack bits into bytes in big endian
            let dataCodewords = [];
            while (dataCodewords.length * 8 < bb.length)
                dataCodewords.push(0);
            bb.forEach((b, i) => dataCodewords[i >>> 3] |= b << (7 - (i & 7)));
            // Create the QR Code object
            return new QrCode(version, ecl, dataCodewords, mask);
        }
        /*-- Accessor methods --*/
        // Returns the color of the module (pixel) at the given coordinates, which is false
        // for light or true for dark. The top left corner has the coordinates (x=0, y=0).
        // If the given coordinates are out of bounds, then false (light) is returned.
        getModule(x, y) {
            return 0 <= x && x < this.size && 0 <= y && y < this.size && this.modules[y][x];
        }
        /*-- Private helper methods for constructor: Drawing function modules --*/
        // Reads this object's version field, and draws and marks all function modules.
        drawFunctionPatterns() {
            // Draw horizontal and vertical timing patterns
            for (let i = 0; i < this.size; i++) {
                this.setFunctionModule(6, i, i % 2 == 0);
                this.setFunctionModule(i, 6, i % 2 == 0);
            }
            // Draw 3 finder patterns (all corners except bottom right; overwrites some timing modules)
            this.drawFinderPattern(3, 3);
            this.drawFinderPattern(this.size - 4, 3);
            this.drawFinderPattern(3, this.size - 4);
            // Draw numerous alignment patterns
            const alignPatPos = this.getAlignmentPatternPositions();
            const numAlign = alignPatPos.length;
            for (let i = 0; i < numAlign; i++) {
                for (let j = 0; j < numAlign; j++) {
                    // Don't draw on the three finder corners
                    if (!(i == 0 && j == 0 || i == 0 && j == numAlign - 1 || i == numAlign - 1 && j == 0))
                        this.drawAlignmentPattern(alignPatPos[i], alignPatPos[j]);
                }
            }
            // Draw configuration data
            this.drawFormatBits(0); // Dummy mask value; overwritten later in the constructor
            this.drawVersion();
        }
        // Draws two copies of the format bits (with its own error correction code)
        // based on the given mask and this object's error correction level field.
        drawFormatBits(mask) {
            // Calculate error correction code and pack bits
            const data = this.errorCorrectionLevel.formatBits << 3 | mask; // errCorrLvl is uint2, mask is uint3
            let rem = data;
            for (let i = 0; i < 10; i++)
                rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
            const bits = (data << 10 | rem) ^ 0x5412; // uint15
            assert(bits >>> 15 == 0);
            // Draw first copy
            for (let i = 0; i <= 5; i++)
                this.setFunctionModule(8, i, getBit(bits, i));
            this.setFunctionModule(8, 7, getBit(bits, 6));
            this.setFunctionModule(8, 8, getBit(bits, 7));
            this.setFunctionModule(7, 8, getBit(bits, 8));
            for (let i = 9; i < 15; i++)
                this.setFunctionModule(14 - i, 8, getBit(bits, i));
            // Draw second copy
            for (let i = 0; i < 8; i++)
                this.setFunctionModule(this.size - 1 - i, 8, getBit(bits, i));
            for (let i = 8; i < 15; i++)
                this.setFunctionModule(8, this.size - 15 + i, getBit(bits, i));
            this.setFunctionModule(8, this.size - 8, true); // Always dark
        }
        // Draws two copies of the version bits (with its own error correction code),
        // based on this object's version field, iff 7 <= version <= 40.
        drawVersion() {
            if (this.version < 7)
                return;
            // Calculate error correction code and pack bits
            let rem = this.version; // version is uint6, in the range [7, 40]
            for (let i = 0; i < 12; i++)
                rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
            const bits = this.version << 12 | rem; // uint18
            assert(bits >>> 18 == 0);
            // Draw two copies
            for (let i = 0; i < 18; i++) {
                const color = getBit(bits, i);
                const a = this.size - 11 + i % 3;
                const b = Math.floor(i / 3);
                this.setFunctionModule(a, b, color);
                this.setFunctionModule(b, a, color);
            }
        }
        // Draws a 9*9 finder pattern including the border separator,
        // with the center module at (x, y). Modules can be out of bounds.
        drawFinderPattern(x, y) {
            for (let dy = -4; dy <= 4; dy++) {
                for (let dx = -4; dx <= 4; dx++) {
                    const dist = Math.max(Math.abs(dx), Math.abs(dy)); // Chebyshev/infinity norm
                    const xx = x + dx;
                    const yy = y + dy;
                    if (0 <= xx && xx < this.size && 0 <= yy && yy < this.size)
                        this.setFunctionModule(xx, yy, dist != 2 && dist != 4);
                }
            }
        }
        // Draws a 5*5 alignment pattern, with the center module
        // at (x, y). All modules must be in bounds.
        drawAlignmentPattern(x, y) {
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++)
                    this.setFunctionModule(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
            }
        }
        // Sets the color of a module and marks it as a function module.
        // Only used by the constructor. Coordinates must be in bounds.
        setFunctionModule(x, y, isDark) {
            this.modules[y][x] = isDark;
            this.isFunction[y][x] = true;
        }
        /*-- Private helper methods for constructor: Codewords and masking --*/
        // Returns a new byte string representing the given data with the appropriate error correction
        // codewords appended to it, based on this object's version and error correction level.
        addEccAndInterleave(data) {
            const ver = this.version;
            const ecl = this.errorCorrectionLevel;
            if (data.length != QrCode.getNumDataCodewords(ver, ecl))
                throw new RangeError("Invalid argument");
            // Calculate parameter numbers
            const numBlocks = QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
            const blockEccLen = QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver];
            const rawCodewords = Math.floor(QrCode.getNumRawDataModules(ver) / 8);
            const numShortBlocks = numBlocks - rawCodewords % numBlocks;
            const shortBlockLen = Math.floor(rawCodewords / numBlocks);
            // Split data into blocks and append ECC to each block
            let blocks = [];
            const rsDiv = QrCode.reedSolomonComputeDivisor(blockEccLen);
            for (let i = 0, k = 0; i < numBlocks; i++) {
                let dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
                k += dat.length;
                const ecc = QrCode.reedSolomonComputeRemainder(dat, rsDiv);
                if (i < numShortBlocks)
                    dat.push(0);
                blocks.push(dat.concat(ecc));
            }
            // Interleave (not concatenate) the bytes from every block into a single sequence
            let result = [];
            for (let i = 0; i < blocks[0].length; i++) {
                blocks.forEach((block, j) => {
                    // Skip the padding byte in short blocks
                    if (i != shortBlockLen - blockEccLen || j >= numShortBlocks)
                        result.push(block[i]);
                });
            }
            assert(result.length == rawCodewords);
            return result;
        }
        // Draws the given sequence of 8-bit codewords (data and error correction) onto the entire
        // data area of this QR Code. Function modules need to be marked off before this is called.
        drawCodewords(data) {
            if (data.length != Math.floor(QrCode.getNumRawDataModules(this.version) / 8))
                throw new RangeError("Invalid argument");
            let i = 0; // Bit index into the data
            // Do the funny zigzag scan
            for (let right = this.size - 1; right >= 1; right -= 2) { // Index of right column in each column pair
                if (right == 6)
                    right = 5;
                for (let vert = 0; vert < this.size; vert++) { // Vertical counter
                    for (let j = 0; j < 2; j++) {
                        const x = right - j; // Actual x coordinate
                        const upward = ((right + 1) & 2) == 0;
                        const y = upward ? this.size - 1 - vert : vert; // Actual y coordinate
                        if (!this.isFunction[y][x] && i < data.length * 8) {
                            this.modules[y][x] = getBit(data[i >>> 3], 7 - (i & 7));
                            i++;
                        }
                        // If this QR Code has any remainder bits (0 to 7), they were assigned as
                        // 0/false/light by the constructor and are left unchanged by this method
                    }
                }
            }
            assert(i == data.length * 8);
        }
        // XORs the codeword modules in this QR Code with the given mask pattern.
        // The function modules must be marked and the codeword bits must be drawn
        // before masking. Due to the arithmetic of XOR, calling applyMask() with
        // the same mask value a second time will undo the mask. A final well-formed
        // QR Code needs exactly one (not zero, two, etc.) mask applied.
        applyMask(mask) {
            if (mask < 0 || mask > 7)
                throw new RangeError("Mask value out of range");
            for (let y = 0; y < this.size; y++) {
                for (let x = 0; x < this.size; x++) {
                    let invert;
                    switch (mask) {
                        case 0:
                            invert = (x + y) % 2 == 0;
                            break;
                        case 1:
                            invert = y % 2 == 0;
                            break;
                        case 2:
                            invert = x % 3 == 0;
                            break;
                        case 3:
                            invert = (x + y) % 3 == 0;
                            break;
                        case 4:
                            invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0;
                            break;
                        case 5:
                            invert = x * y % 2 + x * y % 3 == 0;
                            break;
                        case 6:
                            invert = (x * y % 2 + x * y % 3) % 2 == 0;
                            break;
                        case 7:
                            invert = ((x + y) % 2 + x * y % 3) % 2 == 0;
                            break;
                        default: throw new Error("Unreachable");
                    }
                    if (!this.isFunction[y][x] && invert)
                        this.modules[y][x] = !this.modules[y][x];
                }
            }
        }
        // Calculates and returns the penalty score based on state of this QR Code's current modules.
        // This is used by the automatic mask choice algorithm to find the mask pattern that yields the lowest score.
        getPenaltyScore() {
            let result = 0;
            // Adjacent modules in row having same color, and finder-like patterns
            for (let y = 0; y < this.size; y++) {
                let runColor = false;
                let runX = 0;
                let runHistory = [0, 0, 0, 0, 0, 0, 0];
                for (let x = 0; x < this.size; x++) {
                    if (this.modules[y][x] == runColor) {
                        runX++;
                        if (runX == 5)
                            result += QrCode.PENALTY_N1;
                        else if (runX > 5)
                            result++;
                    }
                    else {
                        this.finderPenaltyAddHistory(runX, runHistory);
                        if (!runColor)
                            result += this.finderPenaltyCountPatterns(runHistory) * QrCode.PENALTY_N3;
                        runColor = this.modules[y][x];
                        runX = 1;
                    }
                }
                result += this.finderPenaltyTerminateAndCount(runColor, runX, runHistory) * QrCode.PENALTY_N3;
            }
            // Adjacent modules in column having same color, and finder-like patterns
            for (let x = 0; x < this.size; x++) {
                let runColor = false;
                let runY = 0;
                let runHistory = [0, 0, 0, 0, 0, 0, 0];
                for (let y = 0; y < this.size; y++) {
                    if (this.modules[y][x] == runColor) {
                        runY++;
                        if (runY == 5)
                            result += QrCode.PENALTY_N1;
                        else if (runY > 5)
                            result++;
                    }
                    else {
                        this.finderPenaltyAddHistory(runY, runHistory);
                        if (!runColor)
                            result += this.finderPenaltyCountPatterns(runHistory) * QrCode.PENALTY_N3;
                        runColor = this.modules[y][x];
                        runY = 1;
                    }
                }
                result += this.finderPenaltyTerminateAndCount(runColor, runY, runHistory) * QrCode.PENALTY_N3;
            }
            // 2*2 blocks of modules having same color
            for (let y = 0; y < this.size - 1; y++) {
                for (let x = 0; x < this.size - 1; x++) {
                    const color = this.modules[y][x];
                    if (color == this.modules[y][x + 1] &&
                        color == this.modules[y + 1][x] &&
                        color == this.modules[y + 1][x + 1])
                        result += QrCode.PENALTY_N2;
                }
            }
            // Balance of dark and light modules
            let dark = 0;
            for (const row of this.modules)
                dark = row.reduce((sum, color) => sum + (color ? 1 : 0), dark);
            const total = this.size * this.size; // Note that size is odd, so dark/total != 1/2
            // Compute the smallest integer k >= 0 such that (45-5k)% <= dark/total <= (55+5k)%
            const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
            assert(0 <= k && k <= 9);
            result += k * QrCode.PENALTY_N4;
            assert(0 <= result && result <= 2568888); // Non-tight upper bound based on default values of PENALTY_N1, ..., N4
            return result;
        }
        /*-- Private helper functions --*/
        // Returns an ascending list of positions of alignment patterns for this version number.
        // Each position is in the range [0,177), and are used on both the x and y axes.
        // This could be implemented as lookup table of 40 variable-length lists of integers.
        getAlignmentPatternPositions() {
            if (this.version == 1)
                return [];
            else {
                const numAlign = Math.floor(this.version / 7) + 2;
                const step = (this.version == 32) ? 26 :
                    Math.ceil((this.version * 4 + 4) / (numAlign * 2 - 2)) * 2;
                let result = [6];
                for (let pos = this.size - 7; result.length < numAlign; pos -= step)
                    result.splice(1, 0, pos);
                return result;
            }
        }
        // Returns the number of data bits that can be stored in a QR Code of the given version number, after
        // all function modules are excluded. This includes remainder bits, so it might not be a multiple of 8.
        // The result is in the range [208, 29648]. This could be implemented as a 40-entry lookup table.
        static getNumRawDataModules(ver) {
            if (ver < QrCode.MIN_VERSION || ver > QrCode.MAX_VERSION)
                throw new RangeError("Version number out of range");
            let result = (16 * ver + 128) * ver + 64;
            if (ver >= 2) {
                const numAlign = Math.floor(ver / 7) + 2;
                result -= (25 * numAlign - 10) * numAlign - 55;
                if (ver >= 7)
                    result -= 36;
            }
            assert(208 <= result && result <= 29648);
            return result;
        }
        // Returns the number of 8-bit data (i.e. not error correction) codewords contained in any
        // QR Code of the given version number and error correction level, with remainder bits discarded.
        // This stateless pure function could be implemented as a (40*4)-cell lookup table.
        static getNumDataCodewords(ver, ecl) {
            return Math.floor(QrCode.getNumRawDataModules(ver) / 8) -
                QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] *
                    QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
        }
        // Returns a Reed-Solomon ECC generator polynomial for the given degree. This could be
        // implemented as a lookup table over all possible parameter values, instead of as an algorithm.
        static reedSolomonComputeDivisor(degree) {
            if (degree < 1 || degree > 255)
                throw new RangeError("Degree out of range");
            // Polynomial coefficients are stored from highest to lowest power, excluding the leading term which is always 1.
            // For example the polynomial x^3 + 255x^2 + 8x + 93 is stored as the uint8 array [255, 8, 93].
            let result = [];
            for (let i = 0; i < degree - 1; i++)
                result.push(0);
            result.push(1); // Start off with the monomial x^0
            // Compute the product polynomial (x - r^0) * (x - r^1) * (x - r^2) * ... * (x - r^{degree-1}),
            // and drop the highest monomial term which is always 1x^degree.
            // Note that r = 0x02, which is a generator element of this field GF(2^8/0x11D).
            let root = 1;
            for (let i = 0; i < degree; i++) {
                // Multiply the current product by (x - r^i)
                for (let j = 0; j < result.length; j++) {
                    result[j] = QrCode.reedSolomonMultiply(result[j], root);
                    if (j + 1 < result.length)
                        result[j] ^= result[j + 1];
                }
                root = QrCode.reedSolomonMultiply(root, 0x02);
            }
            return result;
        }
        // Returns the Reed-Solomon error correction codeword for the given data and divisor polynomials.
        static reedSolomonComputeRemainder(data, divisor) {
            let result = divisor.map(_ => 0);
            for (const b of data) { // Polynomial division
                const factor = b ^ result.shift();
                result.push(0);
                divisor.forEach((coef, i) => result[i] ^= QrCode.reedSolomonMultiply(coef, factor));
            }
            return result;
        }
        // Returns the product of the two given field elements modulo GF(2^8/0x11D). The arguments and result
        // are unsigned 8-bit integers. This could be implemented as a lookup table of 256*256 entries of uint8.
        static reedSolomonMultiply(x, y) {
            if (x >>> 8 != 0 || y >>> 8 != 0)
                throw new RangeError("Byte out of range");
            // Russian peasant multiplication
            let z = 0;
            for (let i = 7; i >= 0; i--) {
                z = (z << 1) ^ ((z >>> 7) * 0x11D);
                z ^= ((y >>> i) & 1) * x;
            }
            assert(z >>> 8 == 0);
            return z;
        }
        // Can only be called immediately after a light run is added, and
        // returns either 0, 1, or 2. A helper function for getPenaltyScore().
        finderPenaltyCountPatterns(runHistory) {
            const n = runHistory[1];
            assert(n <= this.size * 3);
            const core = n > 0 && runHistory[2] == n && runHistory[3] == n * 3 && runHistory[4] == n && runHistory[5] == n;
            return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0)
                + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
        }
        // Must be called at the end of a line (row or column) of modules. A helper function for getPenaltyScore().
        finderPenaltyTerminateAndCount(currentRunColor, currentRunLength, runHistory) {
            if (currentRunColor) { // Terminate dark run
                this.finderPenaltyAddHistory(currentRunLength, runHistory);
                currentRunLength = 0;
            }
            currentRunLength += this.size; // Add light border to final run
            this.finderPenaltyAddHistory(currentRunLength, runHistory);
            return this.finderPenaltyCountPatterns(runHistory);
        }
        // Pushes the given value to the front and drops the last value. A helper function for getPenaltyScore().
        finderPenaltyAddHistory(currentRunLength, runHistory) {
            if (runHistory[0] == 0)
                currentRunLength += this.size; // Add light border to initial run
            runHistory.pop();
            runHistory.unshift(currentRunLength);
        }
    }
    /*-- Constants and tables --*/
    // The minimum version number supported in the QR Code Model 2 standard.
    QrCode.MIN_VERSION = 1;
    // The maximum version number supported in the QR Code Model 2 standard.
    QrCode.MAX_VERSION = 40;
    // For use in getPenaltyScore(), when evaluating which mask is best.
    QrCode.PENALTY_N1 = 3;
    QrCode.PENALTY_N2 = 3;
    QrCode.PENALTY_N3 = 40;
    QrCode.PENALTY_N4 = 10;
    QrCode.ECC_CODEWORDS_PER_BLOCK = [
        // Version: (note that index 0 is for padding, and is set to an illegal value)
        //0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40    Error correction level
        [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
        [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
        [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
        [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], // High
    ];
    QrCode.NUM_ERROR_CORRECTION_BLOCKS = [
        // Version: (note that index 0 is for padding, and is set to an illegal value)
        //0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40    Error correction level
        [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
        [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
        [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
        [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81], // High
    ];
    qrcodegen.QrCode = QrCode;
    // Appends the given number of low-order bits of the given value
    // to the given buffer. Requires 0 <= len <= 31 and 0 <= val < 2^len.
    function appendBits(val, len, bb) {
        if (len < 0 || len > 31 || val >>> len != 0)
            throw new RangeError("Value out of range");
        for (let i = len - 1; i >= 0; i--) // Append bit by bit
            bb.push((val >>> i) & 1);
    }
    // Returns true iff the i'th bit of x is set to 1.
    function getBit(x, i) {
        return ((x >>> i) & 1) != 0;
    }
    // Throws an exception if the given condition is false.
    function assert(cond) {
        if (!cond)
            throw new Error("Assertion error");
    }
    /*---- Data segment class ----*/
    /*
     * A segment of character/binary/control data in a QR Code symbol.
     * Instances of this class are immutable.
     * The mid-level way to create a segment is to take the payload data
     * and call a static factory function such as QrSegment.makeNumeric().
     * The low-level way to create a segment is to custom-make the bit buffer
     * and call the QrSegment() constructor with appropriate values.
     * This segment class imposes no length restrictions, but QR Codes have restrictions.
     * Even in the most favorable conditions, a QR Code can only hold 7089 characters of data.
     * Any segment longer than this is meaningless for the purpose of generating QR Codes.
     */
    class QrSegment {
        /*-- Constructor (low level) and fields --*/
        // Creates a new QR Code segment with the given attributes and data.
        // The character count (numChars) must agree with the mode and the bit buffer length,
        // but the constraint isn't checked. The given bit buffer is cloned and stored.
        constructor(
        // The mode indicator of this segment.
        mode, 
        // The length of this segment's unencoded data. Measured in characters for
        // numeric/alphanumeric/kanji mode, bytes for byte mode, and 0 for ECI mode.
        // Always zero or positive. Not the same as the data's bit length.
        numChars, 
        // The data bits of this segment. Accessed through getData().
        bitData) {
            this.mode = mode;
            this.numChars = numChars;
            this.bitData = bitData;
            if (numChars < 0)
                throw new RangeError("Invalid argument");
            this.bitData = bitData.slice(); // Make defensive copy
        }
        /*-- Static factory functions (mid level) --*/
        // Returns a segment representing the given binary data encoded in
        // byte mode. All input byte arrays are acceptable. Any text string
        // can be converted to UTF-8 bytes and encoded as a byte mode segment.
        static makeBytes(data) {
            let bb = [];
            for (const b of data)
                appendBits(b, 8, bb);
            return new QrSegment(QrSegment.Mode.BYTE, data.length, bb);
        }
        // Returns a segment representing the given string of decimal digits encoded in numeric mode.
        static makeNumeric(digits) {
            if (!QrSegment.isNumeric(digits))
                throw new RangeError("String contains non-numeric characters");
            let bb = [];
            for (let i = 0; i < digits.length;) { // Consume up to 3 digits per iteration
                const n = Math.min(digits.length - i, 3);
                appendBits(parseInt(digits.substring(i, i + n), 10), n * 3 + 1, bb);
                i += n;
            }
            return new QrSegment(QrSegment.Mode.NUMERIC, digits.length, bb);
        }
        // Returns a segment representing the given text string encoded in alphanumeric mode.
        // The characters allowed are: 0 to 9, A to Z (uppercase only), space,
        // dollar, percent, asterisk, plus, hyphen, period, slash, colon.
        static makeAlphanumeric(text) {
            if (!QrSegment.isAlphanumeric(text))
                throw new RangeError("String contains unencodable characters in alphanumeric mode");
            let bb = [];
            let i;
            for (i = 0; i + 2 <= text.length; i += 2) { // Process groups of 2
                let temp = QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45;
                temp += QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1));
                appendBits(temp, 11, bb);
            }
            if (i < text.length) // 1 character remaining
                appendBits(QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bb);
            return new QrSegment(QrSegment.Mode.ALPHANUMERIC, text.length, bb);
        }
        // Returns a new mutable list of zero or more segments to represent the given Unicode text string.
        // The result may use various segment modes and switch modes to optimize the length of the bit stream.
        static makeSegments(text) {
            // Select the most efficient segment encoding automatically
            if (text == "")
                return [];
            else if (QrSegment.isNumeric(text))
                return [QrSegment.makeNumeric(text)];
            else if (QrSegment.isAlphanumeric(text))
                return [QrSegment.makeAlphanumeric(text)];
            else
                return [QrSegment.makeBytes(QrSegment.toUtf8ByteArray(text))];
        }
        // Returns a segment representing an Extended Channel Interpretation
        // (ECI) designator with the given assignment value.
        static makeEci(assignVal) {
            let bb = [];
            if (assignVal < 0)
                throw new RangeError("ECI assignment value out of range");
            else if (assignVal < (1 << 7))
                appendBits(assignVal, 8, bb);
            else if (assignVal < (1 << 14)) {
                appendBits(0b10, 2, bb);
                appendBits(assignVal, 14, bb);
            }
            else if (assignVal < 1000000) {
                appendBits(0b110, 3, bb);
                appendBits(assignVal, 21, bb);
            }
            else
                throw new RangeError("ECI assignment value out of range");
            return new QrSegment(QrSegment.Mode.ECI, 0, bb);
        }
        // Tests whether the given string can be encoded as a segment in numeric mode.
        // A string is encodable iff each character is in the range 0 to 9.
        static isNumeric(text) {
            return QrSegment.NUMERIC_REGEX.test(text);
        }
        // Tests whether the given string can be encoded as a segment in alphanumeric mode.
        // A string is encodable iff each character is in the following set: 0 to 9, A to Z
        // (uppercase only), space, dollar, percent, asterisk, plus, hyphen, period, slash, colon.
        static isAlphanumeric(text) {
            return QrSegment.ALPHANUMERIC_REGEX.test(text);
        }
        /*-- Methods --*/
        // Returns a new copy of the data bits of this segment.
        getData() {
            return this.bitData.slice(); // Make defensive copy
        }
        // (Package-private) Calculates and returns the number of bits needed to encode the given segments at
        // the given version. The result is infinity if a segment has too many characters to fit its length field.
        static getTotalBits(segs, version) {
            let result = 0;
            for (const seg of segs) {
                const ccbits = seg.mode.numCharCountBits(version);
                if (seg.numChars >= (1 << ccbits))
                    return Infinity; // The segment's length doesn't fit the field's bit width
                result += 4 + ccbits + seg.bitData.length;
            }
            return result;
        }
        // Returns a new array of bytes representing the given string encoded in UTF-8.
        static toUtf8ByteArray(str) {
            str = encodeURI(str);
            let result = [];
            for (let i = 0; i < str.length; i++) {
                if (str.charAt(i) != "%")
                    result.push(str.charCodeAt(i));
                else {
                    result.push(parseInt(str.substring(i + 1, i + 3), 16));
                    i += 2;
                }
            }
            return result;
        }
    }
    /*-- Constants --*/
    // Describes precisely all strings that are encodable in numeric mode.
    QrSegment.NUMERIC_REGEX = /^[0-9]*$/;
    // Describes precisely all strings that are encodable in alphanumeric mode.
    QrSegment.ALPHANUMERIC_REGEX = /^[A-Z0-9 $%*+.\/:-]*$/;
    // The set of all legal characters in alphanumeric mode,
    // where each character value maps to the index in the string.
    QrSegment.ALPHANUMERIC_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
    qrcodegen.QrSegment = QrSegment;
})(qrcodegen || (qrcodegen = {}));
/*---- Public helper enumeration ----*/
(function (qrcodegen) {
    var QrCode;
    (function (QrCode) {
        /*
         * The error correction level in a QR Code symbol. Immutable.
         */
        class Ecc {
            /*-- Constructor and fields --*/
            constructor(
            // In the range 0 to 3 (unsigned 2-bit integer).
            ordinal, 
            // (Package-private) In the range 0 to 3 (unsigned 2-bit integer).
            formatBits) {
                this.ordinal = ordinal;
                this.formatBits = formatBits;
            }
        }
        /*-- Constants --*/
        Ecc.LOW = new Ecc(0, 1); // The QR Code can tolerate about  7% erroneous codewords
        Ecc.MEDIUM = new Ecc(1, 0); // The QR Code can tolerate about 15% erroneous codewords
        Ecc.QUARTILE = new Ecc(2, 3); // The QR Code can tolerate about 25% erroneous codewords
        Ecc.HIGH = new Ecc(3, 2); // The QR Code can tolerate about 30% erroneous codewords
        QrCode.Ecc = Ecc;
    })(QrCode = qrcodegen.QrCode || (qrcodegen.QrCode = {}));
})(qrcodegen || (qrcodegen = {}));
/*---- Public helper enumeration ----*/
(function (qrcodegen) {
    var QrSegment;
    (function (QrSegment) {
        /*
         * Describes how a segment's data bits are interpreted. Immutable.
         */
        class Mode {
            /*-- Constructor and fields --*/
            constructor(
            // The mode indicator bits, which is a uint4 value (range 0 to 15).
            modeBits, 
            // Number of character count bits for three different version ranges.
            numBitsCharCount) {
                this.modeBits = modeBits;
                this.numBitsCharCount = numBitsCharCount;
            }
            /*-- Method --*/
            // (Package-private) Returns the bit width of the character count field for a segment in
            // this mode in a QR Code at the given version number. The result is in the range [0, 16].
            numCharCountBits(ver) {
                return this.numBitsCharCount[Math.floor((ver + 7) / 17)];
            }
        }
        /*-- Constants --*/
        Mode.NUMERIC = new Mode(0x1, [10, 12, 14]);
        Mode.ALPHANUMERIC = new Mode(0x2, [9, 11, 13]);
        Mode.BYTE = new Mode(0x4, [8, 16, 16]);
        Mode.KANJI = new Mode(0x8, [8, 10, 12]);
        Mode.ECI = new Mode(0x7, [0, 0, 0]);
        QrSegment.Mode = Mode;
    })(QrSegment = qrcodegen.QrSegment || (qrcodegen.QrSegment = {}));
})(qrcodegen || (qrcodegen = {}));

const BC_MESSAGES={"溫度補償":["温度补偿","Temperature offset"],"目前補償":["当前补偿","Current offset"],"室溫偏高時輸入負值，偏低時輸入正值。輸入 0 可停用補償，不影響空調設定溫度。":["室温读数偏高时输入负值，偏低时输入正值。输入 0 可关闭补偿，不影响空调设定温度。","Use a negative value if the room reads too warm or a positive value if it reads too cool. Enter 0 to turn off the offset. The AC setpoint stays the same."],"可輸入 −10 至 +10 °C，最多兩位小數。":["请输入 −10 至 +10 °C 之间的数值，最多两位小数。","Enter −10 to +10 °C with up to two decimal places."],"切換正負號":["切换正负号","Change sign"],"儲存補償":["保存补偿","Save offset"],"恢復預設":["恢复默认值","Restore default"],"正在讀取溫度補償…":["正在读取温度补偿…","Reading the temperature offset…"],"已儲存溫度補償，重新開機後仍會保留。":["温度补偿已保存，重启后仍会保留。","Offset saved. It will be kept after a restart."],"無法確認儲存結果，請重新讀取溫度補償。":["无法确认保存结果，请重新读取温度补偿。","Could not confirm the save. Reload the offset to check."],"無法讀取溫度補償，請確認連線後重新讀取。":["无法读取温度补偿，请检查连接后重新读取。","Could not read the offset. Check the connection and reload."],"已填入預設值，按「儲存補償」套用。":["已填入默认值，点击“保存补偿”生效。","Default entered. Select Save offset to apply it."],"空調遙控器":["空调遥控器","AC remote"],"空調控制":["空调控制","Controls"],"遙控器配對":["遥控器配对","Pair remote"],"遙控器學碼":["遥控器学习","Learn codes"],"米家":["米家","Mi Home"],"讓舒適，剛剛好。":["调到你喜欢的温度。","Your comfort, your way."],"控制空調、查看室內環境，在這裡一次完成。":["控制空调，查看室内温度和湿度。","Adjust the AC and check the room temperature and humidity."],"連線中":["连接中","Connecting"],"裝置連線中斷，畫面保留最後資料；重新連線後會自動更新。":["设备已断开。当前显示上次的数据，重新连接后会自动更新。","Connection lost. The last readings will refresh when the device reconnects."],"室內溫度":["室内温度","Room temperature"],"相對濕度":["相对湿度","Relative humidity"],"目前網路":["目前网络","Current network"],"讀取中":["读取中","Loading"],"等待裝置資訊":["等待设备信息","Waiting for device info"],"等待狀態":["等待状态","Waiting"],"設定溫度":["设置温度","Set temperature"],"請先完成遙控器配對":["请先配对遥控器","Pair your remote first"],"風速":["风速","Fan speed"],"自動":["自动","Auto"],"低速":["低速","Low"],"中速":["中速","Medium"],"高速":["高速","High"],"依紅外指令與遙控訊號更新，實際運轉請以冷氣為準。":["根据红外指令和遥控器信号更新，实际运行状态以空调为准。","The display follows infrared commands. Check the AC itself to verify operation."],"等待裝置狀態…":["等待设备状态…","Waiting for device status…"],"目前匹配":["当前匹配项","Current match"],"開始配對":["开始配对","Start pairing"],"下一個匹配":["下一个匹配项","Next match"],"取消配對":["取消配对","Cancel pairing"],"使用原有碼庫配對時，設為冷房 25°C 並對準接收頭按風速鍵。已建檔的型號可發送任一收錄的完整設定或獨立關機碼。":["使用内置码库时，把原装遥控器调到制冷 25°C，对准接收头按一下风速键。已录入的型号可以发送任一已采集的完整设置或单独的关机指令。","For the built-in library, set the remote to Cool at 25°C, aim at the receiver and press Fan. For a registered model, send a recorded full setting or its separate off command."],"找不到匹配？":["没有匹配项？","No match?"],"為這個型號建立碼庫 →":["为这个型号创建码库 →","Build a library for this remote →"],"Wi-Fi 連線":["Wi-Fi 设置","Wi-Fi setup"],"找到的網路":["找到的网络","Available networks"],"讀取網路清單…":["读取网络列表…","Scanning for networks…"],"重新讀取":["重新读取","Reload settings"],"Wi-Fi 名稱":["Wi-Fi 名称","Wi-Fi name"],"Wi-Fi 密碼":["Wi-Fi 密码","Wi-Fi password"],"顯示":["显示","Show"],"儲存並連線":["保存并连接","Save and connect"],"更換網路時頁面可能暫時離線。連線完成後，請使用裝置的新 IP 開啟此頁。":["更换网络时页面可能暂时离线。连接完成後，请使用设备的新 IP 开启此页。","This page may disconnect when you switch networks. Reopen it at the device’s new IP address."],"加入 Matter 家庭":["加入 Matter 家庭","Join a Matter home"],"讀取配對視窗狀態…":["读取配对窗口状态…","Checking pairing window…"],"開放配對 15 分鐘":["开启配对 15 分钟","Allow pairing for 15 min"],"清除 Matter 家庭配對":["清除 Matter 家庭配对","Remove all Matter homes"],"已加入家庭，配對碼已隱藏。需要新增家庭時，按「開放配對 15 分鐘」，或從原家庭 App 分享。":["已加入家庭，配对码已隐藏。要添加家庭，请点击“开启配对 15 分钟”，或从原家庭 App 分享。","Already paired. Codes are hidden. To add a home, open pairing for 15 minutes or share the device from the original home app."],"等待配對碼":["等待配对码","Waiting for code"],"掃描即可開始配對":["扫码开始配对","Scan to pair"],"尚未加入家庭時會自動開放配對。先讓裝置與家庭中樞連上同一網路，再從支援 Matter 的 App 加入裝置。":["还未加入家庭时，配对窗口会自动开启。先将控制器和家庭中枢连入同一网络，再用支持 Matter 的 App 添加设备。","Pairing opens automatically until the first home is added. Connect the controller and home hub to the same network, then add the device in a Matter app."],"手動配對碼":["手动配对码","Manual pairing code"],"複製配對碼":["复制配对码","Copy code"],"查看 QR 碼內容":["查看二维码内容","View QR code data"],"等待裝置提供":["等待设备提供","Waiting for device"],"空調包含風速調整能力；App 是否顯示控制項目取決於平台支援。QR 碼於此頁離線產生。":["控制器支持调节风速，App 能否显示该选项取决于平台。二维码在本页离线生成。","Fan speed controls depend on app support. The QR code is generated locally in this page."],"米家 12G 模組":["米家 12G 模块","Mi Home 12G module"],"等待模組狀態…":["等待模块状态…","Waiting for module…"],"串口診斷":["串口诊断","Serial diagnostics"],"等待診斷資料…":["等待诊断数据…","Waiting for diagnostics…"],"最近 30 秒有有效串口回覆":["最近 30 秒有有效串口回复","Valid reply in the past 30 seconds"],"米家模組開始配網":["开启米家配网","Start Mi Home setup"],"顯示「待配網」時，可用米家 App 新增裝置。未入網的 12G 模組連續回報配網逾時後，控制器會自動重開配網。已加入家庭時，請勿按上方按鈕。":["显示“待配网”时，在米家 App 添加设备。未入网的 12G 模块连续上报配网超时后，控制器会自动重启配网。已加入家庭时，请勿点击上面的按钮。","When “Ready for setup” appears, add the device in Mi Home. After repeated timeouts, setup restarts automatically for an unbound 12G module. If already paired, leave the button above alone."],"串口安靜不代表米家離線。控制設定共用；紅外無法確認冷氣實際執行。此介面提供開關、模式、溫度與風速。":["串口暂时没有回复并不代表米家离线。各平台共享开关、模式、温度和风速设置。红外指令无法确认空调的实际运行状态。","A quiet serial port does not mean Mi Home is offline. Power, mode, temperature and fan settings are shared. Infrared commands cannot verify the actual AC state."],"裝置資訊與維護":["设备信息与维护","Device info and maintenance"],"裝置實體與維護":["设备实体与维护","Entities and actions"],"重整紅外接收":["重置红外接收","Reset IR receiver"],"重新檢查通訊":["重新检查通信","Check connection"],"重新啟動":["重启","Restart"],"BC7215A · ESPHome + Matter + 米家 + BLE":["BC7215A · ESPHome + Matter + 米家 + BLE","BC7215A · ESPHome + Matter + Mi Home + BLE"],"Gen2 v2.2.29 · 本機控制":["Gen2 v2.2.29 · 本地控制","Gen2 v2.2.29 · Local control"],"微信小程式":["微信小程序","WeChat mini program"],"空調遙控器 · BC7215A":["空调遥控器 · BC7215A","AC remote · BC7215A"],"頁面導覽":["页面导览","Page navigation"],"室內環境":["室内环境","Room conditions"],"降低一度":["降低一度","Lower temperature by one degree"],"提高一度":["提高一度","Raise temperature by one degree"],"空調模式":["空调模式","AC mode"],"輸入完整的 Wi-Fi 名稱":["输入完整的 Wi-Fi 名称","Enter the full network name"],"輸入密碼；開放網路可留空":["输入密码，开放网络可留空","Leave blank for an open network"],"顯示密碼":["显示密码","Show password"],"Matter 配對 QR 碼":["Matter 配对 二维码","Matter pairing QR code"],"關機":["关机","Off"],"冷房":["制冷","Cool"],"暖房":["制热","Heat"],"除濕":["除湿","Dry"],"送風":["送风","Fan"],"裝置尚未連線，請稍後再試":["设备尚未连接，请稍後再试","Device offline. Try again shortly."],"指令未成功送達，請確認連線後再試":["指令未成功发送，请确认连接後再试","Could not deliver the command. Check the connection and try again."],"指令已送達，等待裝置狀態更新":["指令已发送，等待设备状态更新","Command sent. Waiting for an update."],"讓米家模組進入配網模式？既有米家連線可能中斷。ESPHome、Matter 與冷氣配對資料會保留。":["让米家模块进入配网模式？既有米家连接可能中断。ESPHome、Matter 与空调配对数据会保留。","Start Mi Home setup? This may interrupt the current Mi Home connection. ESPHome, Matter and remote settings will be kept."],"清除所有 Matter 家庭配對？Apple 家庭等控制器將無法繼續控制，需要重新加入。Wi-Fi 與冷氣配對會保留。":["清除所有 Matter 家庭配对？Apple 家庭等控制器将无法继续控制，需要重新加入。Wi-Fi 与空调配对会保留。","Remove all Matter homes? Controllers such as Apple Home will need to add this device again. Wi-Fi and remote pairing will be kept."],"重新啟動空調遙控器？":["重启空调遥控器？","Restart the AC remote?"],"米家配網請求已送達，請查看模組狀態":["米家配网请求已发送，请查看模块状态","Setup requested. Check the Mi Home module status."],"操作已送達，請查看遙控器配對狀態":["操作已发送，请查看遥控器配对状态","Request sent. Check the remote pairing status."],"裝置已連線":["设备已连接","Connected"],"連線中斷":["连接中断","Disconnected"],"等待裝置狀態":["等待设备状态","Waiting for status"],"開放中，請搜尋 BCAC- 開頭的主機":["开放中，请搜寻 BCAC- 开头的主机","Enabled. Look for a device starting with BCAC-"],"已關閉":["已关闭","Disabled"],"備用 AP／等待連線":["备用热点 / 等待连接","Setup hotspot / waiting for Wi-Fi"],"IP位址":["IP地址","IP address"],"已同步最後有效狀態":["已同步上次的有效设置","Last known settings synced"],"狀態尚未確認；請觀察冷氣或用原廠遙控器同步":["状态尚未确认；请观察空调或用原装遥控器同步","State unconfirmed. Check the AC or use the original remote to sync."],"Matter配對碼":["Matter配对码","Matter pairing code"],"Matter手動配對碼":["Matter手动配对码","Manual Matter code"],"尚未收到米家模組狀態":["尚未收到米家模块状态","Waiting for Mi Home status"],"管理頁離線":["管理页离线","Dashboard offline"],"等待資料":["等待数据","Waiting for data"],"有":["有","Yes"],"無（不代表米家離線）":["无（不代表米家离线）","No recent reply. Mi Home may still be online."],"手動15分鐘":["手动15分钟","Manual, 15 min"],"正在讀取 Matter 狀態；未配對時將自動開放掃碼":["正在读取 Matter 状态；未配对时将自动开放扫码","Checking Matter status. Pairing opens automatically before the first home is added."],"QR 碼產生失敗，請使用手動碼":["二维码产生失败，请使用手动配对码","Could not generate the QR code. Use the manual code."],"配對資料識別碼":["配对数据标识符","Pairing ID"],"碼庫版本":["码库版本","Library version"],"Wi-Fi 基地台":["Wi-Fi 接入点","Wi-Fi access point"],"執行":["执行","Run"],"操作已送達，請查看運作狀態":["操作已发送，请查看运行状态","Request sent. Check the device status."],"已複製 Matter 配對碼":["已复制 Matter 配对码","Matter pairing code copied"],"請長按手動配對碼以複製":["请长按手动配对码以复制","Press and hold the manual code to copy it"],"選擇網路，或在下方手動輸入":["选择网络，或在下方输入网络名称","Select a network or enter its name below"],"清單暫無網路，請在下方輸入名稱":["列表暂无网络，请在下方输入名称","No networks found. Enter the name below."],"無法讀取網路清單；請確認裝置連線。":["无法读取网络列表；请确认设备连接。","Could not scan networks. Check the device connection."],"隱藏":["隐藏","Hide"],"Wi-Fi 名稱長度超過限制。":["Wi-Fi 名称不能超过 32 字节。","Network name exceeds 32 bytes."],"Wi-Fi 密碼至少需要 8 個字元。":["Wi-Fi 密码至少需要 8 字节。","The Wi-Fi password must be at least 8 bytes."],"正在儲存…":["正在保存…","Saving…"],"設定已送達，正在嘗試連線（尚未確認成功）。\n若備用 AP 消失，請回到家中網路並開啟裝置的新 IP。":["已发送设置，正在尝试连接，尚未确认成功。\n如果备用热点消失，请切回家庭网络，用设备的新 IP 地址打开本页。","Settings sent. Waiting for Wi-Fi to connect. If the hotspot disappears, rejoin your home network and open the new device IP address."],"未能確認儲存結果，請確認裝置連線後重試。":["未能确认保存结果，请确认设备连接後重试。","Save unconfirmed. Check your connection and try again."],"收到無法解析的裝置資料，等待下一次更新":["收到无法解析的设备数据，等待下一次更新","Could not read the device data. Waiting for the next update."],"← 返回空調控制":["← 返回空调控制","← Back to controls"],"為遙控器型號建立碼庫":["为遥控器型号创建码库","Build a remote code library"],"模塊網頁已連線，BC7215A 紅外控制器尚未就緒。請查看下方運作狀態；若顯示 UART 沒有回覆，請檢查紅外板供電、共地及收發線，再到控制首頁的「裝置資訊與維護」按「重新檢查通訊」。":["模块网页已连接，BC7215A 红外控制器尚未就绪。请查看下方运行状态；若显示 UART 没有回复，请检查红外板供电、共地及收发线，再到控制首页的“设备信息与维护”按“重新检查通信”。","The page is connected, but the BC7215A infrared controller is not ready. Check its status below. If UART does not respond, check the IR board’s power, common ground and TX/RX wiring. On the dashboard, open Device info and maintenance and select Check connection."],"用一台模塊依序收錄原遙控器的完整設定。實測後，下載碼包交給韌體開發者，讓後續生產的模塊也能配對這個型號。":["用一台模块依序收录原遥控器的完整设置。实测後，下载码包交给固件开发者，让後续生产的模块也能配对这个型号。","Capture complete settings from one remote. Test them, then send the exported file to the firmware developer to support this model on other devices."],"品牌與遙控器型號":["品牌与遥控器型号","Brand and remote model"],"固定型號識別":["固定型号 ID","Model ID"],"型號識別請用小寫英文字母或數字開頭，可含連字號、底線或小數點。同一型號以後沿用相同識別。":["型号 ID 请以小写英文字母或数字开头，可包含连字符、下划线或英文句点。相同型号请沿用同一个 ID。","Start with a lowercase letter or digit. You can also use hyphens, underscores and dots. Reuse the same ID for this model."],"我已核對本機所有舊樣本，都來自手上這個型號。":["我已核对本地所有旧样本，都来自手上这个型号。","I verified that all previous samples on this device belong to this remote model."],"確認型號":["确认型号","Confirm model"],"編輯型號資料":["编辑型号信息","Edit model"],"支援的模式":["支持的模式","Supported modes"],"每個模式可分別指定風速及溫度。固定風速只選一項，固定溫度把上下限填成同一值。若遙控器在某模式不顯示溫度，可約定單一代表值（例如 25°C）。":["每个模式可分别指定风速及温度。固定风速只选一项，固定温度把上下限填成同一值。若遥控器在某模式不显示温度，可约定单一代表值（例如 25°C）。","Choose fan speeds and a temperature range for each mode. For a fixed speed, select just one. For a fixed temperature, set both limits to the same value. If the remote shows no temperature, choose a placeholder such as 25°C."],"確認收錄範圍":["确认采集范围","Confirm settings"],"調整收錄範圍":["调整采集范围","Edit settings"],"準備設定時先遮住模塊的接收頭，調到目標的前一格。對準接收頭短按一次，讓遙控器顯示指定的完整狀態。要重送時，遮住接收頭調回前一格，再對準重做。每組接收兩次，保存成功才會進入下一組。":["准备设置时先遮住模块的接收头，调到目标的前一格。对准接收头短按一次，让遥控器显示指定的完整状态。要重送时，遮住接收头调回前一格，再对准重做。每组接收两次，保存成功才会进入下一组。","Cover the receiver and set the remote one step away from the target. Uncover it and briefly press the key to reach the target. Repeat this process for the second capture. The guide advances after both signals are saved."],"本次目標":["本次目标","Current target"],"請先確認型號及收錄範圍":["请先确认型号及采集范围","Confirm the model and settings first"],"開始逐組學碼":["开始逐组学码","Start learning"],"暫停學碼":["暂停学习","Pause learning"],"把模塊的發射頭對準冷氣。先從關機狀態測試開機，再測模式、升降溫、風速，最後連續兩次測關機，確認第二次仍保持關機。可反覆選取下方的已學設定進行實測。":["把模块的发射头对准空调。先从关机状态测试开机，再测模式、升降温、风速，最後连续两次测关机，确认第二次仍保持关机。可反覆选取下方的已学设置进行实测。","Aim the transmitter at the AC. With the AC off, test power on, then mode, temperature and fan speed. Finally send Off twice and check that the AC stays off. Repeat any test below."],"要實測的設定":["要实测的设置","Setting to test"],"發送到冷氣":["发送到空调","Send to AC"],"我已用這台冷氣實測開關、所選模式、溫度與風速。":["我已用这台空调实测开关、所选模式、温度与风速。","I tested power, all selected modes, temperature and fan settings on this AC."],"下載量產用型號碼包":["下载量产用型号码包","Download production codes"],"下載目前樣本供分析":["下载目前样本供分析","Download samples for review"],"若手邊只有遙控器，或某組訊號一直學不起來，可先把已保存的樣本下載交回專案分析。":["若手边只有遥控器，或某组信号一直学不起来，可先把已保存的样本下载交回项目分析。","If you only have the remote or cannot capture some settings, download the saved samples for analysis."],"下載後，把":["下载后，请将","Send the"],"檔案交回這個專案。開發者會將此型號加入 components 的內建碼庫，重新編譯量產 BIN。新模塊燒錄該 BIN 後，即可配對此型號。":["文件发给开发者。开发者会把此型号加入内置码库，并重新编译量产固件。新模块烧录该固件后即可配对这个型号。","file to the developer. They can add this model to the built-in library and compile production firmware so that other devices can pair with it."],"碼庫管理與單組重學":["码库管理与单组重学","Manage libraries and relearn codes"],"目前控制使用的碼庫":["目前控制使用的码库","Active code library"],"使用":["使用","Use"],"電源":["电源","Power"],"開機完整設定":["开机完整设置","Full power-on setting"],"獨立關機":["独立关机","Separate off command"],"模式":["模式","Mode"],"溫度 °C":["温度 °C","Temperature °C"],"重學或新增這一組":["重学或添加这一组","Learn or replace this setting"],"最低溫 °C":["最低温 °C","Minimum °C"],"最高溫 °C":["最高温 °C","Maximum °C"],"自動風":["自动风","Auto fan"],"低風":["低风","Low"],"中風":["中风","Medium"],"高風":["高风","High"],"遙控器型號學碼 · BC7215A":["遥控器学习 · BC7215A","Learn remote codes · BC7215A"],"確認手上的遙控器":["确认手上的遥控器","Identify the remote"],"照遙控器背面或電池蓋上的標示填寫":["照遥控器背面或电池盖上的标示填写","Check the back or battery cover"],"例如 ac-rm23":["例如 ac-rm23","e.g. ac-rm23"],"選擇這個型號實際支援的設定":["选择这个型号实际支持的设置","Choose supported settings"],"依照提示發送遙控訊號":["依照提示发送遥控信号","Send signals from the remote"],"收錄進度":["收录进度","Capture progress"],"實測冷氣並下載型號碼包":["测试空调并下载型号码包","Test the AC and export codes"],"型號已確認。":["型号已确认。","Model confirmed."],"模塊未確認型號，請核對後再試。":["模块未确认型号，请核对後再试。","Model not confirmed. Check it and retry."],"等待裝置連線":["等待设备连接","Waiting for connection"],"模塊已有尚未標記型號的樣本。請核對來源，或在下方碼庫管理逐筆移除。":["模块已有尚未标记型号的样本。请核对来源，或在下方码库管理逐笔移除。","This device has samples without a model. Check where they came from or remove them individually under Manage libraries."],"一台學習模塊一次收錄一個型號。":["一台学习模块一次收录一个型号。","Learn one model at a time on each device."],"請勾選支援的模式，並為每個模式選擇至少一種風速及有效的溫度範圍。":["请勾选支持的模式，并为每个模式选择至少一种风速及有效的温度范围。","Select a mode and choose at least one fan speed and a valid temperature range for every selected mode."],"確認收錄範圍後顯示進度。":["确认采集范围後显示进度。","Progress appears after you confirm the settings."],"收錄範圍已學齊":["采集范围已学齐","All selected settings captured"],"每次準備好指定設定後對準接收頭短按。請使用能從關機直接開到這個設定的訊號。":["每次准备好指定设置後对准接收头短按。请使用能从关机直接开到这个设置的信号。","Aim at the receiver and press briefly. Send a signal that starts the AC from off with the target settings."],"對準接收頭送出關機指令。準備第二次時先遮住接收頭，把遙控器調回開機，再對準送出關機。":["对准接收头送出关机指令。准备第二次时先遮住接收头，把遥控器调回开机，再对准送出关机。","Send Off. Cover the receiver while you turn the remote back on, then uncover it and send Off again."],"請在下一步實測冷氣。":["请在下一步测试空调。","Test the AC in the next step."],"準備好遙控器後開始；頁面會跳過已保存的設定。":["准备好遥控器後开始；页面会跳过已保存的设置。","Start when the remote is ready. Saved settings are skipped."],"2／2　請再發送一次相同設定。":["2／2　请再发送一次相同设置。","2/2  Send the same setting again."],"1／2　請發送指定設定。":["1／2　请发送指定设置。","1/2  Send the requested setting."],"等待模塊開始接收…":["等待模块开始接收…","Waiting for the receiver…"],"繼續收錄缺少的設定":["继续收录缺少的设置","Resume missing settings"],"讀取模塊的學碼進度…":["读取模块的学码进度…","Reading learning progress…"],"請先在下方碼庫管理選用「本機學碼庫」，再發送實測。":["请先在下方码库管理选择“本地学码库”，再发送实测。","Select “Local library” under Manage libraries before testing."],"原有規則碼庫":["内置规则码库","Built-in rules"],"本機學碼庫":["本地学码库","Local library"],"移除":["移除","Remove"],"開始學碼":["开始学码","Start learning"],"選用碼庫":["选择码库","Select library"],"移除樣本":["移除样本","Remove sample"],"請核對固定型號識別和舊樣本歸屬選項。":["请核对固定型号识别和旧样本归属选项。","Check the model ID and ownership of the existing samples."],"請核對模式、溫度和風速後再試。":["请核对模式、温度和风速後再试。","Check the mode, temperature and fan speed, then try again."],"請重新選擇清單中的碼庫。":["请重新选择列表中的码库。","Select a library from the list again."],"請重新選擇要移除的樣本。":["请重新选择要移除的样本。","Select the sample to remove again."],"請核對目前的學碼狀態。":["请核对目前的学码状态。","Check the current learning status."],"請直接從模塊首頁進入「遙控器學碼」，再送出操作。":["请从设备首页进入“遥控器学习”后重试。","Open Learn codes from the device dashboard and try again."],"模塊忙碌或現有樣本已綁定型號。請核對第一步的型號與樣本歸屬後再試。":["模块忙碌或现有样本已绑定型号。请核对第一步的型号与样本归属後再试。","The device is busy or samples are already linked to a model. Check the model and sample ownership in step one."],"操作與模塊目前的狀態衝突，請核對顯示的型號與學碼進度後再試。":["操作与模块目前的状态冲突，请核对显示的型号与学码进度後再试。","The device state changed. Check the model and progress, then try again."],"請從模塊首頁重新開啟學碼頁，載入與韌體相符的頁面。":["请从设备首页重新打开“遥控器学习”，加载与固件匹配的页面。","Reopen Learn codes from the dashboard to load the correct version for this firmware."],"學碼服務暫時無法使用，請等裝置就緒後再試。":["学码服务暂时无法使用，请等设备就绪後再试。","Learning is unavailable. Wait for the device to be ready."],"請先查看模塊目前的型號與學碼進度，再決定是否重試。":["请先查看模块目前的型号与学码进度，再决定是否重试。","Check the model and progress before trying again."],"未收到模塊的操作確認，請先查看目前進度。":["未收到模块的操作确认，请先查看目前进度。","No confirmation received. Check progress before retrying."],"連線中斷或回覆逾時。請等候裝置重新連線，再核對目前進度。":["连接中断或回复超时。请等候设备重新连接，再核对目前进度。","Connection lost or timed out. Reconnect and check progress."],"已暫停。下次會從尚未保存的設定繼續。":["已暂停。下次会从尚未保存的设置继续。","Paused. Resume from the next missing setting."],"碼庫已改變，請核對後再實測。":["码库已改变，请核对後再实测。","Library changed. Check it before testing."],"測試指令未送達。":["测试指令未发送。","Test command not delivered."],"無法發送實測指令。":["无法发送实测指令。","Could not send the test command."],"樣本讀取失敗，請確認連線後重新下載。":["样本读取失败，请确认连接後重新下载。","Could not read the sample. Check the connection and download again."],"樣本與指定設定不符，請檢查該組樣本。":["样本与指定设置不符，请检查该组样本。","The sample does not match the requested setting. Check this sample."],"匯出期間碼庫改變，請核對設定後重新下載。":["导出期间码库改变，请核对设置後重新下载。","Library changed during export. Check settings and download again."],"匯出失敗，請重試。":["导出失败，请重试。","Export failed. Try again."],"無法讀取模塊狀態。":["无法读取模块状态。","Could not read device status."],"模塊的學碼庫資料無效。":["模块的学码库数据无效。","Invalid local library data."],"模塊正進行其他操作。請核對型號及進度。":["模块正进行其他操作。请核对型号及进度。","The device is busy. Check the model and progress."],"引導已暫停。請從缺少的設定繼續。":["引导已暂停。请从缺少的设置继续。","Guide paused. Resume with the missing settings."],"設定已保存。可在下方實測冷氣反應。":["设置已保存。可在下方测试空调反应。","Setting saved. Test the AC below."],"本次未確認保存。請查看模塊提示，再次開始目前缺少的設定。":["本次未确认保存。请查看模块提示，再次开始目前缺少的设置。","Save unconfirmed. Check the device message and restart the missing setting."],"連線中斷，引導已暫停。重新連線後可繼續缺少的設定。":["连接中断，引导已暂停。重新连接後可继续缺少的设置。","Connection lost. The guide is paused. Reconnect to resume."],"運作狀態_Status":["运行状态_Status","Status_Status"],"米家模組狀態":["米家模块状态","Mi Home module"],"米家串口診斷":["米家串口诊断","Mi Home serial diagnostics"],"米家模組最近有回覆":["米家模块最近有回复","Recent Mi Home reply"],"空調":["空调","AC"],"運作狀態":["运行状态","Status"],"候選序號":["候选序号","Match number"],"學碼庫資訊":["学码库信息","Learned library"],"已配對":["已配对","Remote paired"],"本次已同步":["本次已同步","State synced"],"取消學碼":["取消学码","Cancel learning"],"使用本機學碼庫":["使用本地学码库","Use local library"],"使用原有碼庫":["使用原有码库","Use built-in codes"],"清除Matter家庭配對":["清除Matter家庭配对","Remove all Matter homes"],"開啟Matter配對":["开启Matter配对","Open Matter pairing"],"連線狀態":["连接状态","Connection"],"室內濕度":["室内湿度","Room humidity"],"WiFi訊號":["WiFi信号","Wi-Fi signal"],"運作時間":["运行时间","Uptime"],"Matter配對狀態":["Matter配对状态","Matter pairing"],"WiFi名稱":["WiFi名称","Wi-Fi name"],"WiFi基地台":["WiFi接入点","Wi-Fi access point"],"裝置MAC":["设备MAC","Device MAC"],"微信藍牙控制":["微信蓝牙控制","WeChat Bluetooth control"],"已切換碼庫；未發送紅外，等待遙控器同步":["已切换码库；未发送红外，等待遥控器同步","Library changed. No IR sent. Waiting for the remote to sync."],"已恢復上次配對；請用遙控器同步狀態":["已恢复上次配对；请用遥控器同步状态","Previous pairing restored. Use the remote to sync."],"已送出配網請求":["已送出配网请求","Setup requested"],"已配網（上次記錄，等待米家回報）":["已配网（上次记录，等待米家上报）","Previously paired. Waiting for Mi Home."],"已配網（收到米家控制）":["已配网（收到米家控制）","Paired. Mi Home command received."],"已清除遙控器配對，已保留學碼與網路設定":["已清除遥控器配对，已保留学码与网络设置","Remote pairing cleared. Learned codes and network settings kept."],"已移除此設定的本機樣本；量產碼庫不受影響":["已移除此设置的本地样本；量产码库不受影响","Local sample removed. Production codes are unchanged."],"已過濾目前配對無法解析的訊號；保留最後有效狀態":["已过滤目前配对无法解析的信号；保留最後有效状态","Unknown signal ignored. Last settings retained."],"已辨識並選用量產碼包；不需重新學碼，請測試實際控制":["已识别并选择量产码包；不需重新学码，请测试实际控制","Production codes selected. Test the AC without relearning."],"已聯網":["已联网","Online"],"升級中":["升级中","Updating"],"未匹配，請確認冷房25°C後再試":["未匹配，请确认制冷25°C後再试","No match. Set Cool to 25°C and retry."],"未匹配。請發送此型號已收錄的設定，或設冷房25°C按風速鍵重試":["未匹配。请发送此型号已收录的设置，或设制冷25°C按风速键重试","No match. Send a saved setting or choose Cool at 25°C and press Fan."],"未保存":["未保存","Not saved"],"收到切換電源碼，但起始電源狀態未知":["收到切换电源码，但起始电源状态未知","Power toggle received. Previous power state unknown."],"收到原廠遙控器訊號，已更新HA":["收到原装遥控器信号，已更新HA","Remote signal received. Home Assistant updated."],"收到過多訊號，請隔兩秒再短按一次風速鍵":["收到过多信号，请隔两秒再短按一次风速键","Too many signals. Wait two seconds and briefly press Fan."],"收到遙控器訊號；部分設定無法辨識，未辨識欄位保留前值，接收繼續":["收到遥控器信号；部分设置无法识别，未识别栏位保留前值，接收继续","Remote detected. Unrecognized settings keep their previous values. Still listening."],"收到碼包內的遙控訊號；已同步設定":["收到码包内的遥控信号；已同步设置","Known remote code received. Settings synced."],"收到碼包尚未收錄的訊號；保留顯示值，實際狀態未知":["收到码包尚未收录的信号；保留显示值，实际状态未知","Unknown code. Last settings retained. Actual AC state unknown."],"此訊號已對應另一組設定；不能用同一切換碼冒充不同狀態":["此信号已对应另一组设置；不能用同一切换码冒充不同状态","Signal already assigned. A toggle cannot represent two separate settings."],"沒有下一個匹配，保留原匹配":["没有下一个匹配，保留原匹配","No more matches. Current match retained."],"兩次訊號不同；請確認模式、溫度、風速相同後重送，或取消重學":["两次信号不同；请确认模式、温度、风速相同後重送，或取消重学","Signals differ. Match the mode, temperature and fan speed, then resend or cancel."],"尚未收到模組回覆":["尚未收到模块回复","Waiting for module reply"],"尚未配對":["尚未配对","Unpaired"],"尚未配對／無有效碼包":["尚未配对／无有效码包","Unpaired / no valid codes"],"忽略解碼錯誤訊號；保留最後有效狀態，接收監測中":["忽略解码错误信号；保留最後有效状态，接收监测中","Decoding failed. Last settings retained. Monitoring reception."],"所選學碼庫無有效資料；請選擇碼庫或重新學習":["所选学码库无有效数据；请选择码库或重新学习","The selected library has no valid codes. Choose another or relearn."],"空調程式庫未產生指令，請重啟並重新配對":["空调程序库未产生指令，请重启并重新配对","No command generated. Restart and pair again."],"空調程式庫未產生設定指令，請重啟並重新配對":["空调程序库未产生设置指令，请重启并重新配对","No settings command generated. Restart and pair again."],"型號識別碼儲存失敗，請重試":["型号标识符保存失败，请重试","Could not save model ID. Try again."],"待配網":["待配网","Ready for setup"],"恢復基礎封包失敗；請重新配對":["恢复基础数据包失败；请重新配对","Could not restore the base packet. Pair again."],"紅外接收已重新啟動；空調狀態沿用上次記錄":["红外接收已重启；空调状态沿用上次记录","IR receiver restarted. Last AC settings retained."],"紅外發送完成回覆逾時":["红外发送完成回复超时","IR transmission confirmation timed out."],"紅外傳送異常，這次指令未確認完成":["红外传送异常，这次指令未确认完成","IR transmission error. Completion unconfirmed."],"紅外線已發送；狀態依指令更新":["红外已发送；状态依指令更新","IR sent. Settings updated from the command."],"紅外線忙碌或通訊異常，配對未清除。請稍後重試":["红外忙碌或通信异常，配对未清除。请稍後重试","IR busy or connection error. Pairing retained. Try again later."],"候選計數後恢復配對失敗；請重新檢查通訊":["候选计数後恢复配对失败；请重新检查通信","Could not restore the match after counting. Check the connection."],"原有碼庫配對已保存，但切換來源失敗；保留先前碼庫":["原有码库配对已保存，但切换来源失败；保留先前码库","Pairing saved but library switch failed. Previous library retained."],"原碼庫尚未配對；請按開始配對":["原码库尚未配对；请按开始配对","No built-in match yet. Select Start pairing."],"訊號未通過檢查，請用冷房25°C、間隔兩秒短按一次風速鍵":["信号未通过检查，请用制冷25°C、间隔两秒短按一次风速键","Signal check failed. Set Cool to 25°C, wait two seconds and briefly press Fan."],"訊號對應多款量產碼包；請從學碼頁明確選擇型號":["信号对应多款量产码包；请从学码页明确选择型号","Multiple matching profiles. Choose the model on the Learn codes page."],"配對已取消；恢復先前學碼庫，等待同步":["配对已取消；恢复先前学码库，等待同步","Pairing canceled. Previous library restored. Waiting for sync."],"配對已取消；按開始配對可重新開始":["配对已取消；按开始配对可重新开始","Pairing canceled. Select Start pairing to retry."],"配對已保存；請用原廠遙控器調溫確認同步":["配对已保存；请用原装遥控器调温确认同步","Pairing saved. Change temperature on the original remote to check sync."],"配對已載入；狀態為上次記錄，等待同步":["配对已加载；状态为上次记录，等待同步","Pairing loaded. Showing last settings until sync."],"配對中：已建檔型號請發送一組收錄的設定；原有規則碼庫請設冷房25°C按風速鍵":["配对中：已建档型号请发送一组收录的设置；内置规则码库请设制冷25°C按风速键","Pairing. Send a saved setting or set Cool to 25°C and press Fan for the built-in library."],"配對中：遙控器設冷房25°C，對準接收頭按風速鍵":["配对中：遥控器设制冷25°C，对准接收头按风速键","Pairing. Set Cool to 25°C, aim at the receiver and press Fan."],"配對中":["配对中","Pairing"],"配對成功但保存失敗；重開機需重配":["配对成功但保存失败；重启需重配","Paired but not saved. Pair again after restarting."],"配對視窗已開啟":["配对窗口已开启","Pairing window open"],"配對視窗已開啟（手動15分鐘）":["配对窗口已开启（手动15分钟）","Pairing open for 15 min (manual)"],"配對視窗準備中，將自動開啟":["配对窗口准备中，将自动开启","Pairing will open automatically"],"配網中":["配网中","Setup in progress"],"配網指令傳送失敗":["配网指令传送失败","Could not send setup request"],"配網逾時，已自動重新送出配網請求":["配网超时，已自动重新送出配网请求","Setup timed out. A new setup request was sent automatically."],"配網逾時":["配网超时","Setup timed out"],"探測1500ms內未收到UART資料；已恢復接收，可重試通訊":["探测1500ms内未收到UART数据；已恢复接收，可重试通信","No UART data within 1,500 ms. Receiver restored. Check the connection again."],"探測收到UART資料但未確認7A；請查看RX紀錄並重試通訊":["探测收到UART数据但未确认7A；请查看RX记录并重试通信","UART data received without 7A. Check the RX log and retry."],"探測前RX持續有資料；未送探測，請停止遙控器發射後重試":["探测前RX持续有数据；未送探测，请停止遥控器发射後重试","RX continuously active. Stop using the remote and retry the check."],"探測時MOD讀回不是低電位；未送探測，請查看GPIO狀態":["探测时MOD读回不是低电位；未送探测，请查看GPIO状态","MOD did not read low. Check GPIO status before retrying."],"接收重整時恢復配對失敗；請重新檢查通訊":["接收重置时恢复配对失败；请重新检查通信","Could not restore pairing on receiver reset. Check the connection."],"接收異常，背景恢復中；保留最後有效狀態":["接收异常，背景恢复中；保留最後有效状态","Recovering reception in the background. Last settings retained."],"清除失敗，已還原遙控器配對":["清除失败，已还原遥控器配对","Clear failed. Remote pairing restored."],"清除失敗，請檢查儲存空間與配對狀態":["清除失败，请检查保存空间与配对状态","Clear failed. Check storage and pairing status."],"這組模式／溫度／風速或關機碼尚未學習；未發送紅外":["这组模式／温度／风速或关机码尚未学习；未发送红外","No code learned for this setting or off command. No IR sent."],"通訊正常，尚未配對；請按開始配對":["通信正常，尚未配对；请按开始配对","Connected. Select Start pairing to pair your remote."],"無法開始學習：請確認設定並等待目前操作完成":["无法开始学习：请确认设置并等待目前操作完成","Cannot start learning. Verify the settings and wait for the current action to finish."],"量產碼庫":["量产码库","Production library"],"新增家庭可手動開放15分鐘":["添加家庭可手动开放15分钟","Open pairing for 15 min to add a home"],"補充取樣：先調24°C，再對準接收頭按升溫回25°C":["补充取样：先调24°C，再对准接收头按升温回25°C","Extra sample needed. Set 24°C, aim at the receiver and raise to 25°C."],"補充取樣：保持冷房25°C，按風速鍵":["补充取样：保持制冷25°C，按风速键","Extra sample needed. Keep Cool at 25°C and press Fan."],"補充取樣：循環模式，最後切回冷房25°C":["补充取样：循环模式，最後切回制冷25°C","Extra sample needed. Cycle modes and return to Cool at 25°C."],"補充取樣失敗；請重試，必要時重新配對":["补充取样失败；请重试，必要时重新配对","Extra capture failed. Retry or pair again if needed."],"解析失敗且恢復原配對失敗；請重新檢查通訊":["解析失败且恢复原配对失败；请重新检查通信","Decoding and pairing recovery failed. Check the connection."],"網路異常":["网络异常","Network error"],"需補充取樣：維持冷房25°C，再發送一次完整訊號":["需补充取样：维持制冷25°C，再发送一次完整信号","Keep Cool at 25°C and send the full setting again."],"模組三次未確認回覆；已停止重試，請檢查通訊":["模块三次未确认回复；已停止重试，请检查通信","No confirmation after three attempts. Retries stopped. Check the connection."],"模組未確認回覆；背景重試中":["模块未确认回复；背景重试中","No reply yet. Retrying in the background."],"模組在線（未回報配網狀態）":["模块在线（未上报配网状态）","Module online. Setup status unknown."],"樣本已保存；切換碼庫失敗，請手動選擇本機學碼庫":["样本已保存；切换码库失败，请手动选择本地学码库","Sample saved. Select Local library manually."],"樣本保存未確認；請檢查儲存空間後重新學習":["样本保存未确认；请检查保存空间後重新学习","Save unconfirmed. Check storage and relearn."],"碼庫不存在或選擇保存失敗":["码库不存在或选择保存失败","Library missing or selection not saved."],"請先完成配對或結束學習":["请先完成配对或结束学习","Complete pairing or finish learning first."],"請等待目前操作完成或先取消學習":["请等待目前操作完成或先取消学习","Wait for the current operation or cancel learning."],"學習已取消；未新增或覆寫樣本，請同步冷氣狀態":["学习已取消；未添加或覆写样本，请同步空调状态","Learning canceled. No samples changed. Sync the AC state."],"學習逾時已取消；未保存不完整樣本":["学习超时已取消；未保存不完整样本","Learning timed out. Incomplete samples were discarded."],"學碼 1／2：請發送畫面指定的完整設定；請勿長按":["学码 1／2：请发送画面指定的完整设置；请勿长按","Learning 1/2. Send the full setting shown with a short press."],"學碼 2／2：請再次發送完全相同的完整設定；必要時先背對接收頭調整再調回":["学码 2／2：请再次发送完全相同的完整设置；必要时先背对接收头调整再调回","Learning 2/2. Send the exact same setting. If needed, turn away while resetting the remote."],"學碼已保存；本機碼庫已啟用，請測試冷氣實際反應":["学码已保存；本地码库已启用，请测试空调实际反应","Code saved. Local library enabled. Test the AC."],"學碼紅外發送完成回覆逾時；不自動重送":["学码红外发送完成回复超时；不自动重送","Learned IR code confirmation timed out. No automatic retry."],"學碼庫已載入；未發送紅外，等待同步":["学码库已加载；未发送红外，等待同步","Local library loaded. No IR sent. Waiting for sync."],"學碼訊號無效；請重新短按，保留已收到的第一份樣本":["学码信号无效；请重新短按，保留已收到的第一份样本","Invalid signal. Press briefly again. First sample retained."],"學碼訊號超過四段；未保存截斷樣本，請短按重試":["学码信号超过四段；未保存截断样本，请短按重试","Signal exceeds four segments. Nothing saved. Try a short press."],"辨識到量產碼包，但保存選擇失敗":["识别到量产码包，但保存选择失败","Production codes found but selection could not be saved."],"檢查 BC7215A 通訊：先喚醒模組":["检查 BC7215A 通信：先唤醒模块","Checking BC7215A connection. Waking up the module."],"斷網重連":["断网重连","Reconnecting"],"BUSY或UART通訊異常；已恢復接收，可重試通訊":["BUSY或UART通信异常；已恢复接收，可重试通信","BUSY or UART error. Receiver restored. Retry the connection check."],"UART CTS 設定失敗；請檢查通訊後重試":["UART CTS 设置失败；请检查通信後重试","UART CTS setup failed. Check the connection and try again."],"隱藏密碼":["隐藏密码","Hide password"],"語言":["语言","Language"],"已完成 Matter 配對":["已完成 Matter 配对","Paired with Matter"],"尚未完成 Matter 配對":["尚未完成 Matter 配对","Matter setup incomplete"],"學碼 2／2：請再次發送完全相同的完整設定":["学码 2／2：请再次发送完全相同的完整设置","Learning 2/2. Send the exact same setting."],"空調遙控器 · 本機控制":["空调遥控器 · 本地控制","AC remote · Local control"],"本機控制":["本地控制","Local control"],"待機":["待机","Standby"],"正常":["正常","OK"],"無":["无","None"],"學碼中":["学码中","Learning"],"已取消配對":["已取消配对","Pairing canceled"],"未配對":["未配对","Unpaired"],"已關機":["已关机","Off"],"開機":["开机","On"],"未連線":["未连接","Offline"],"重試":["重试","Retry"],"操作":["操作","Action"],"本機碼庫":["本地码库","Local library"],"學碼已保存；本機碼庫已啟用":["已保存并启用本地码库","Code saved. Local library enabled."],"學習已取消":["已取消学习","Learning canceled"],"Wi-Fi 預設開啟。尚未儲存網路時，每次開機都會立即開啟配網熱點，15 分鐘內未完成配網就會關閉。已儲存網路時，開機直接連線，不開熱點。連按 SW2 三下可關閉或重新開啟 Wi-Fi，重啟後仍保留設定。連按十下可暫時開啟熱點，設定 2.4 GHz 網路。":["Wi-Fi 默认开启。未保存网络时，每次开机都会立即开启配网热点，15 分钟内未完成配网就会关闭。已保存网络时，开机直接连接，不开热点。连按 SW2 三下可关闭或重新开启 Wi-Fi，重启后仍保留设置。连按十下可临时开启热点，配置 2.4 GHz 网络。","Wi-Fi is on by default. Without a saved network, the setup hotspot opens immediately at every startup and closes after 15 minutes if setup is incomplete. With a saved network, the device connects directly without opening a hotspot. Press SW2 3 times to turn Wi-Fi off or back on. The device remembers your choice after a restart. Press SW2 10 times to open a temporary hotspot and set up a 2.4 GHz network."],"藍牙暫時無法使用":["蓝牙暂时不可用","Bluetooth temporarily unavailable"],"藍牙全天開啟，附近任何手機都能發起配對，無需按鍵。請在可信環境使用。":["蓝牙全天开启，附近任何手机都能发起配对，无需按键。请在可信环境使用。","Bluetooth is always on. Any nearby phone can request pairing without pressing a button. Use only in a trusted location."],"微信藍牙控制_WeChatBLE":["微信蓝牙控制_WeChatBLE","WeChat Bluetooth_WeChatBLE"],"無線發射功率":["无线发射功率","Transmit power"],"微信藍牙":["微信蓝牙","WeChat Bluetooth"],"儲存功率":["保存功率","Save Wi-Fi power"],"Wi-Fi 預設為中功率（上限 15 dBm）。調整此設定不影響微信藍牙或米家 12G。":["Wi-Fi 默认为中功率（上限 15 dBm）。调整此设置不影响微信蓝牙或米家 12G。","Wi-Fi defaults to medium power (up to 15 dBm). Changing this setting does not affect WeChat Bluetooth or Mi Home 12G."],"已儲存，無線功率尚未套用。請重啟後再檢查。":["已保存，无线功率尚未生效。请重启后再检查。","Settings saved. Power change failed. Restart and check again."],"已儲存 Wi-Fi 功率。":["已保存 Wi-Fi 功率。","Wi-Fi power saved."],"無法確認儲存結果，請重新讀取功率。":["无法确认保存结果，请重新读取功率。","Save could not be confirmed. Reload the power settings."],"無法取得功率，請確認連線後重新讀取。":["无法获取功率，请确认连接后重新读取。","Check your connection and reload the power settings."],"低 · 11 dBm":["低 · 11 dBm","Low · 11 dBm"],"中 · 15 dBm":["中 · 15 dBm","Medium · 15 dBm"],"高 · 20 dBm":["高 · 20 dBm","High · 20 dBm"],"固定低功率 · −6 dBm":["固定低功率 · −6 dBm","Fixed low power · −6 dBm"],"LED 亮度":["LED 亮度","LED brightness"],"Wi-Fi／米家燈與 IR 燈":["Wi-Fi／米家指示灯和红外指示灯","Wi-Fi/Mijia and IR indicators"],"關閉":["关闭","Off"],"預設 25%。配對時，對應的燈會暫時使用 100% 亮度，即使平時設為關閉。白色電源燈亮度固定。":["默认为 25%。配对时，相应的指示灯会暂时使用 100% 亮度，即使平时设为关闭。白色电源灯亮度固定。","The default is 25%. During pairing, the corresponding indicator uses 100% brightness, even if set to Off. The white power light has a fixed brightness."],"儲存亮度":["保存亮度","Save brightness"],"正在讀取亮度…":["正在读取亮度…","Loading brightness…"],"已儲存亮度，重新開機後仍會保留。":["亮度已保存，重启后仍然有效。","Brightness saved. It will stay the same after a restart."],"無法確認儲存結果，請重新讀取亮度。":["无法确认是否保存成功，请重新读取亮度。","Could not confirm the change. Reload the brightness setting."],"無法取得亮度，請確認連線後重新讀取。":["无法获取亮度，请检查连接后重新读取。","Check your connection and reload the brightness setting."],"遙控器相容性測試":["遥控器兼容性测试","Remote compatibility test"],"保持此區展開，對準模組按原廠遙控器，每次間隔 3 秒。測試只記錄接收結果，冷氣是否動作請另外確認。":["展开此区域，用原装遥控器对准模块按键，每次间隔 3 秒。这里只记录接收结果，请另行检查空调是否响应。","Keep this section open and aim the original remote at the module. Wait 3 seconds between presses. This checks reception only. Check the AC’s response separately."],"等待新訊號":["等待新信号","Waiting for a new signal"],"有訊號未記錄，請放慢速度重試。":["部分信号未记录，请放慢速度重试。","Some signals were missed. Press more slowly and try again."],"先測冷房 24°C 的風速":["先测试制冷 24°C 的风速","First try each fan speed in Cool at 24°C"],"再試其他溫度、模式和開關機。勾選代表已收到，空白表示尚未驗證。":["再测试其他温度、模式和开关机。有勾表示已收到，无勾表示尚未验证。","Then try other temperatures, modes and power on and off. A check mark means a signal was received. Other settings are unverified."],"遙控器品牌":["遥控器品牌","Remote brand"],"遙控器型號":["遥控器型号","Remote model"],"匯出測試紀錄":["导出测试记录","Export test log"],"清除測試紀錄":["清除测试记录","Clear test log"],"已接收":["已接收","Signal received"],"只辨識到部分設定":["仅识别到部分设置","Only some settings were recognized"],"紅外晶片無法解碼":["红外芯片无法解码","IR chip could not decode the signal"],"訊號不完整，請重新短按":["信号不完整，请再次短按","Incomplete signal. Press briefly again."],"封包長度未通過檢查":["数据包长度未通过检查","Unexpected packet length"],"延伸格式標記不符":["扩展格式标记不匹配","Extension markers do not match"],"校驗失敗，請重新短按":["校验失败，请再次短按","Checksum failed. Press briefly again."],"重複傳送的內容不一致":["重复发送的内容不一致","Repeated signal blocks differ"],"訊號段數不符":["信号段数不匹配","Unexpected number of signal blocks"],"碼庫找不到匹配":["码库中找不到匹配项","No matching remote in the library"],"目前匹配無法解析":["当前匹配无法解析","Current profile cannot read the signal"],"這組設定尚未學習":["尚未学习这组设置","This setting has not been learned"],"訊號符合多款遙控器":["信号符合多款遥控器","Several remote models match"],"已收到取樣，請依配對或學碼提示繼續":["已收到样本，请按配对或学习提示继续","Sample received. Continue with the pairing or learning instructions."],"已配對，請測試新訊號":["已配对，请测试新信号","Paired. Press a button on the remote."],"紀錄只保存在此瀏覽器。填寫品牌與型號後即可匯出 JSON 檔。":["记录仅保存在此浏览器中。填写品牌和型号后即可导出 JSON 文件。","Records stay in this browser. Add a brand and model to export a JSON file."],"無法使用瀏覽器儲存空間，請在離開頁面前匯出紀錄。":["无法使用浏览器存储空间，请在离开页面前导出记录。","Browser storage unavailable. Export the log before leaving."],"上次訊號":["上次信号","Previous signal"],"段數":["段数","Blocks"],"已還原延伸碼":["已还原扩展码","Extended code recovered"],"無法讀取紅外診斷，正在重試":["无法读取红外诊断，正在重试","Cannot read IR diagnostics. Retrying…"],"清除此遙控器在本瀏覽器的測試紀錄？裝置配對會保留。":["清除此遥控器在本浏览器中的测试记录？设备配对将保留。","Clear this remote’s test log from this browser? The pairing will be kept."]};
// All resources are bundled locally. Only presentation strings pass through
// this module. Keep command values, entity names used for lookups and exports raw.
const UI = (() => {
  const languages = ['zh-Hant','zh-Hans','en'];
  const storageKey = 'bc7215.web.language';
  function initial() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (languages.includes(saved)) return saved;
    } catch {} // storage can be unavailable in a captive portal
    for (const lang of navigator.languages || [navigator.language]) {
      if (/^zh(?:-|$)/i.test(lang))
        return /^zh-(?:Hans|CN|SG|MY)(?:-|$)/i.test(lang) ? 'zh-Hans' : 'zh-Hant';
      if (/^en(?:-|$)/i.test(lang)) return 'en';
    }
    return 'zh-Hant';
  }
  let language = initial();
  const original = new WeakMap();
  const attrs = [];
  let root, title, select;
  const choose = (sc,en) => language === 'en' ? en : sc;
  const entry = key => Object.prototype.hasOwnProperty.call(BC_MESSAGES,key) ? BC_MESSAGES[key][language==='en'?1:0] : key;
  function t(text) {
    if (language==='zh-Hant' || !text) return text;
    if (Object.prototype.hasOwnProperty.call(BC_MESSAGES,text)) return entry(text);
    let m;
    if ((m=/^(.+?)；配對紀錄\s*(\d+)\s*組$/.exec(text))) {
      const prefix=m[1].split('；').map(entry).join(choose('，','. '));
      return prefix+choose('，配对记录 '+m[2]+' 组','. Matter fabrics: '+m[2]);
    }
    if ((m=/^候選 (\d+)／(共|至少) (\d+) 個$/.exec(text)))
      return choose('候选 '+m[1]+' / '+(m[2]==='共'?'共':'至少')+' '+m[3]+' 个',
                    'Match '+m[1]+' of '+(m[2]==='至少'?'at least ':'')+m[3]);
    if ((m=/^候選 (\d+)／總數未知$/.exec(text))) return choose('候选 '+m[1]+' / 总数未知','Match '+m[1]+' / total unknown');
    if ((m=/^(.+)；本機已學 (\d+)／(\d+) 組；量產碼庫 (\d+) 款$/.exec(text))) {
      const name=['原有規則碼庫','本機學碼庫','量產碼庫'].includes(m[1]) ? entry(m[1]) : m[1];
      return name+choose('，已学习 '+m[2]+'/'+m[3]+' 组，量产码库 '+m[4]+' 款',
                         ' · Learned '+m[2]+'/'+m[3]+' · Production profiles '+m[4]);
    }
    if ((m=/^開機 · (.+?) (\d+)°C · (.+)$/.exec(text)))
      return choose('开机','On')+' · '+entry(m[1])+' '+m[2]+'°C · '+entry(m[3]);
    if ((m=/^已確認 (.*)（([a-z0-9._-]+)）。$/.exec(text))) return choose('已确认 '+m[1]+'（'+m[2]+'）。','Confirmed '+m[1]+' ('+m[2]+').');
    if ((m=/^模塊已登記型號識別 (\S+)。/.exec(text)))
      return choose('已登记型号 ID '+m[1]+'。填写品牌和型号后，点击“确认型号”继续采集。',
                    'Registered model ID '+m[1]+'. Enter the brand and model, then select Confirm model to continue.');
    if ((m=/^預計收錄 (\d+) 組/.exec(text))) return choose('预计采集 '+m[1]+' 组，含一组单独的关机指令。',m[1]+' settings planned, including a separate off command.');
    if ((m=/^已保存 (\d+)／(\d+) 組，尚缺 (\d+) 組。$/.exec(text))) return choose('已保存 '+m[1]+'/'+m[2]+' 组，还缺 '+m[3]+' 组。',m[1]+' of '+m[2]+' saved, '+m[3]+' remaining.');
    if ((m=/^本機共保存 (\d+) 組。/.exec(text))) return choose('本地已保存 '+m[1]+' 组。重新打开页面后可以继续采集。','Saved on this device: '+m[1]+'. Reopen this page to resume missing settings.');
    if ((m=/^(移除|重新學習|已要求發送)「(.+)」/.exec(text))) {
      const setting=t(m[2]);
      if (m[1]==='移除') return choose('删除“'+setting+'”的本地样本？','Remove the local sample for “'+setting+'”?');
      if (m[1]==='重新學習') return choose('重新学习“'+setting+'”？保存后会替换原样本。','Relearn “'+setting+'”? Saving replaces the existing sample.');
      return choose('已请求发送“'+setting+'”，请观察空调反应。','Requested “'+setting+'”. Check the AC for a response.');
    }
    if ((m=/^讀取第 (\d+)／(\d+) 組…$/.exec(text))) return choose('正在读取第 '+m[1]+'/'+m[2]+' 组…','Reading '+m[1]+' of '+m[2]+'…');
    if ((m=/^已匯出 (\d+)(?:／(\d+))? 組.*?請交回 (.+?)，/.exec(text))) {
      return m[2] ? choose('已导出 '+m[1]+'/'+m[2]+' 组样本。请将 '+m[3]+' 和缺失或异常的设置发给开发者。','Exported '+m[1]+' of '+m[2]+'. Send '+m[3]+' and details of any missing or faulty settings for review.') :
        choose('已导出 '+m[1]+' 组。请将 '+m[3]+' 发给开发者制作量产固件。','Exported '+m[1]+' settings. Send '+m[3]+' to the developer for production firmware.');
    }
    if ((m=/^([12]／2　.+?。) (.+)$/.exec(text))) return entry(m[1])+' '+t(m[2]);
    if ((m=/^(HTTP \d+)。(.*)$/.exec(text))) return m[1]+choose('。',' · ')+t(m[2]);
    if ((m=/^(確認型號|開始學碼|暫停學碼|選用碼庫|移除樣本)：(.+)$/.exec(text))) return entry(m[1])+choose('：',': ')+t(m[2]);
    if ((m=/^([^_]+)(_\w+)$/.exec(text))) return entry(m[1])+m[2];
    return text;
  }
  // Keep the source on the text node so replaced rows can be garbage-collected.
  function bind(node, raw) {
    if (!node || !/[一-龥]/.test(raw)) return;
    original.set(node, raw);
    const msg=raw.trim();
    node.data=raw.replace(msg,()=>t(msg));
  }
  function put(el,raw) {
    const s=String(raw ?? '');
    el.textContent=s;
    bind(el.firstChild,s);
  }
  function option(raw,value) {
    const el=new Option(raw,value);
    bind(el.firstChild,raw);
    return el;
  }
  function setAttribute(el,name,raw) {
    el.setAttribute(name,t(raw));
    const old=attrs.find(a=>a.el===el&&a.name===name);
    if (old) old.raw=raw;
    else attrs.push({el,name,raw});
  }
  function refresh() {
    document.documentElement.lang=language;
    document.title=t(title);
    select.value=language;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node=walker.currentNode;
      if (original.has(node)) bind(node,original.get(node));
    }
    for (const {el,name,raw} of attrs) el.setAttribute(name,t(raw));
  }
  // Bind only static markup once, before network data and user input arrive.
  function mount() {
    root=document.querySelector('esp-app');
    title=document.title;
    const holder=document.createElement('label');
    holder.className='locale-choice';
    holder.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg><select id="language" aria-label="語言"></select>';
    select=holder.querySelector('select');
    for (const [index,label] of ['繁體中文','简体中文','English'].entries()) {
      const o=new Option(label,languages[index]);o.lang=languages[index];select.add(o);
    }
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) bind(walker.currentNode,walker.currentNode.data);
    root.querySelector('header').append(holder);
    for (const name of ['aria-label','placeholder','title','alt']) {
      root.querySelectorAll('['+name+']').forEach(el=>{
        const raw=el.getAttribute(name);
        if (/[一-龥]/.test(raw)) setAttribute(el,name,raw);
      });
    }
    select.addEventListener('change',()=>{
      if (!languages.includes(select.value)) return;
      language=select.value;
      try {localStorage.setItem(storageKey,language);} catch {}
      refresh();
    });
    refresh();
  }
  return {t,put,option,setAttribute,mount};
})();

// Passive IR reception checks. Never send an IR command from this panel.
// Only the most recent frame is available. Baselines do not count as tests.
function addRemoteChecks(){
  const box=document.createElement('details');
  box.id='ir-test';
  box.innerHTML='<summary>遙控器相容性測試</summary>'+
    '<p class="hint">保持此區展開，對準模組按原廠遙控器，每次間隔 3 秒。測試只記錄接收結果，冷氣是否動作請另外確認。</p>'+
    '<div class="status-box" role="status"><span id="ir-status">等待新訊號</span><strong id="ir-value"></strong><small id="ir-frame"></small></div>'+
    '<p class="hint" id="ir-gap" hidden>有訊號未記錄，請放慢速度重試。</p>'+
    '<div id="ir-checks" hidden>'+
    '<h4>先測冷房 24°C 的風速</h4><div id="ir-fans"></div>'+
    '<p class="hint">再試其他溫度、模式和開關機。勾選代表已收到，空白表示尚未驗證。</p>'+
    '<div id="ir-modes"></div><div id="ir-list"></div>'+
    '<div class="ir-labels"><label>遙控器品牌<input id="ir-brand" maxlength="48" autocomplete="off"></label>'+
    '<label>遙控器型號<input id="ir-model" maxlength="64" autocomplete="off"></label></div>'+
    '<p class="hint" id="ir-storage"></p>'+
    '<div class="buttons"><button id="ir-export" type="button" disabled>匯出測試紀錄</button><button id="ir-reset" type="button">清除測試紀錄</button></div></div>';
  document.getElementById('pairing').append(box);
  return function init(){
    const el=id=>box.querySelector('#ir-'+id);
    const fans=['自動','低速','中速','高速'],modes=['自動','冷房','暖房','除濕','送風'];
    const reasons={
      none:'等待新訊號',ok:'已接收',partial:'只辨識到部分設定',decoder:'紅外晶片無法解碼',
      incomplete:'訊號不完整，請重新短按',length:'封包長度未通過檢查',header:'延伸格式標記不符',
      checksum:'校驗失敗，請重新短按',repeat:'重複傳送的內容不一致',segments:'訊號段數不符',
      unmatched:'碼庫找不到匹配',parser:'目前匹配無法解析',unknown_code:'這組設定尚未學習',
      ambiguous:'訊號符合多款遙控器',sample:'已收到取樣，請依配對或學碼提示繼續',paired:'已配對，請測試新訊號'
    };
    const validResult=k=>Object.hasOwn(reasons,k);
    const range=(x,end)=>Number.isInteger(x)&&x>=0&&x<=end;
    const num32=x=>range(x,4294967295);
    const metadata=d=>range(d.bits,65535)&&range(d.segments,255);
    const fields=d=>metadata(d)&&range(d.status,255)&&range(d.signature,255);
    function reading(d){
      if(!metadata(d)||!d.bits||!d.segments||typeof d.recovered!=='boolean')return;
      const {power,mode,fan,temperature,bits,segments,recovered}=d;
      if(power===0)return {power,mode:-1,temperature:-1,fan:-1,bits,segments,recovered};
      if(power===1&&range(mode,4)&&range(fan,3)&&range(temperature,30)&&temperature>=16)
        return {power,mode,temperature,fan,bits,segments,recovered};
    }
    const t=UI.t,put=(id,text)=>UI.put(el(id),text);
    const schema='bc7215.ir-compat.v1';
    const setting=o=>[o.power,o.mode,o.temperature,o.fan].join('/');
    const issue=o=>[o.result,o.status,o.signature,o.bits,o.segments].join('/');
    const excluded=['none','sample','paired','ok'];
    function problem(d){
      if(!fields(d)||!validResult(d.result)||excluded.includes(d.result))return;
      const {result,status,signature,bits,segments}=d;
      return {result,status,signature,bits,segments,count:1};
    }
    const records=new Map();
    let previous,active,record,recent,live=false,canStore=true;
    let observations=new Map(),issues=new Map();
    function store(){
      record.brand=el('brand').value;record.model=el('model').value;
      record.observations=[...observations.values()];record.issues=[...issues.values()];
      records.set(active,record);
      try{localStorage.setItem(active,JSON.stringify(record));canStore=true;}catch{canStore=false;}
      controls();
    }
    function controls(){
      put('storage',canStore?'紀錄只保存在此瀏覽器。填寫品牌與型號後即可匯出 JSON 檔。':'無法使用瀏覽器儲存空間，請在離開頁面前匯出紀錄。');
      el('export').disabled=!record||!record.brand.trim()||!record.model.trim()||(!observations.size&&!issues.size);
    }
    function load(key,d){
      active=key;
      el('checks').hidden=!key;
      observations.clear();issues.clear();
      record=null;
      if(!key)return;
      record={schema,firmware:'2.2.29',brand:'',model:'',source:d.source,profile:d.profile,observations:[],issues:[]};
      let item=records.get(key);
      if(!item)try{item=JSON.parse(localStorage.getItem(key));}catch{canStore=false;}
      if(item&&item.schema===schema&&item.firmware===record.firmware&&item.source===d.source&&item.profile===d.profile){
        if(typeof item.brand==='string')record.brand=item.brand.slice(0,48);
        if(typeof item.model==='string')record.model=item.model.slice(0,64);
        if(Array.isArray(item.observations))for(const sample of item.observations.slice(0,301)){
          const o=sample&&reading(sample);if(o)observations.set(setting(o),o);
        }
        if(Array.isArray(item.issues))for(const sample of item.issues.slice(0,32)){
          const p=sample&&problem(sample);
          if(p&&num32(sample.count)&&sample.count){p.count=sample.count;issues.set(issue(p),p);}
        }
        record.observations=[...observations.values()];record.issues=[...issues.values()];
      }
      el('brand').value=record.brand;el('model').value=record.model;
      controls();
    }
    function add(d){
      const o=d.result==='ok'&&reading(d);
      if(o)observations.set(setting(o),o);
      else{
        const p=problem(d);
        if(!p)return;
        const id=issue(p),old=issues.get(id);
        if(old)old.count=Math.min(old.count+1,4294967295);
        else if(issues.size<32)issues.set(id,p);
      }
      store();
    }
    function chips(id,labels,seen){
      el(id).replaceChildren(...labels.map((label,i)=>{
        const s=document.createElement('span');
        s.textContent=(seen(i)?'✓ ':'')+t(label);
        if(seen(i))s.className='ir-seen';
        return s;
      }));
    }
    const describe=o=>o.power===0?t('關機'):[t(modes[o.mode]),o.temperature+'°C',t(fans[o.fan])].join(' · ');
    function draw(){
      const d=recent;
      if(!d)return;
      const o=d.result==='ok'&&reading(d);
      const result=d.result==='ok'&&!o?'partial':d.result;
      const note=!d.seq||result==='none'?t(d.paired?'等待新訊號':'請先完成遙控器配對'):
        (live?'':t('上次訊號')+' · ')+t(reasons[result]);
      el('status').textContent=note;
      el('value').textContent=o?describe(o):'';
      const hex=x=>'0x'+x.toString(16).padStart(2,'0').toUpperCase();
      el('frame').textContent=!d.seq||result==='none'?'':[
        '#'+d.seq,d.bits+' bits',t('段數')+' '+d.segments,hex(d.status)+' / '+hex(d.signature),
        d.recovered?t('已還原延伸碼'):''].filter(Boolean).join(' · ');
      if(!record)return;
      const rows=[...observations.values()];
      chips('fans',fans,i=>rows.some(o=>o.mode===1&&o.temperature===24&&o.fan===i));
      chips('modes',['開機','關機',...modes],i=>rows.some(o=>i<2?o.power===1-i:o.mode===i-2));
      const list=el('list');
      list.replaceChildren();
      for(const item of rows.sort((a,b)=>a.mode-b.mode||a.temperature-b.temperature||a.fan-b.fan)){
        const entry=document.createElement('div');entry.textContent=describe(item);list.append(entry);
      }
      for(const p of issues.values()){
        const entry=document.createElement('div');
        entry.textContent=t(reasons[p.result])+' · '+p.bits+' bits × '+p.count;
        list.append(entry);
      }
    }
    function update(d){
      if(!d||!num32(d.seq)||!num32(d.uptime_ms)||!num32(d.source)||typeof d.paired!=='boolean'||
         !validResult(d.result)||!fields(d)||typeof d.profile!=='string'||(d.paired&&!/^[0-9a-f]{8}$/i.test(d.profile)))throw Error();
      const key=d.paired&&d.phase==='listen'?[schema,'2.2.29',d.source,d.profile].join('.'):null;
      const baseline=!previous||previous.uptime_ms>d.uptime_ms||d.seq<previous.seq||key!==active||previous.phase!==d.phase;
      const diff=baseline?0:d.seq-previous.seq;
      previous=d;
      if(!baseline&&!diff)return;
      if(key!==active)load(key,d);
      recent=d;
      live=diff>0;
      el('gap').hidden=diff<2;
      if(key&&live)add(d); // Only the latest observed event, never fill a gap.
      draw();
    }
    let epoch=0,timer;
    async function poll(id){
      try{
        const res=await fetch('/ir/diagnostics',{cache:'no-store',signal:AbortSignal.timeout(4000)});
        if(!res.ok)throw Error();
        const d=await res.json();
        if(epoch===id)update(d);
      }catch{
        if(epoch===id){
          recent=previous=null;
          put('status','無法讀取紅外診斷，正在重試');
          el('frame').textContent=el('value').textContent='';
        }
      }
      if(epoch===id)timer=setTimeout(()=>poll(id),previous?950:3000);
    }
    function restart(){
      clearTimeout(timer);epoch++;previous=recent=null;
      el('checks').hidden=true;active=undefined;record=null;
      el('gap').hidden=true;
      el('frame').textContent=el('value').textContent='';
      put('status','等待新訊號');
      if(box.open&&!document.hidden)poll(epoch);
    }
    box.addEventListener('toggle',restart);
    document.addEventListener('visibilitychange',restart);
    document.getElementById('language').addEventListener('change',draw);
    el('brand').oninput=el('model').oninput=()=>{if(record)store();};
    el('reset').onclick=()=>{
      if(!record||!confirm(t('清除此遙控器在本瀏覽器的測試紀錄？裝置配對會保留。')))return;
      records.delete(active);
      try{localStorage.removeItem(active);}catch{}
      restart();
    };
    el('export').onclick=()=>{
      if(!record||el('export').disabled)return;
      const a=document.createElement('a');
      a.download='ir-compat-'+record.profile+'.json';
      const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
      a.href=url;box.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),10000);
    };
  };
}

// Firmware-local dashboard. No CDN, telemetry, or remote QR service.
if (!/^\/learn\/?$/.test(location.pathname)) {
document.title = '空調遙控器 · BC7215A';
const viewport = document.createElement('meta');
viewport.name = 'viewport'; viewport.content = 'width=device-width,initial-scale=1';
document.head.append(viewport);
const app = document.querySelector('esp-app');
app.innerHTML = `<main>
 <header><div class="brand"><div class="mark"><svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 9h16c6 0 6-7 1-7M3 14h20c5 0 5 7 0 7M3 19h10c5 0 5 7 1 7"/></svg></div><div><h1>空調遙控器</h1><div class="eyebrow">BC7215A · HOME CLIMATE</div></div></div><nav aria-label="頁面導覽"><a href="#control">空調控制</a><a href="#pairing">遙控器配對</a><a href="/learn/">遙控器學碼</a><a href="#wifi">Wi-Fi</a><a href="#matter">Matter</a><a href="#mijia">米家</a></nav></header>
 <section class="intro"><div><h2>讓舒適，剛剛好。</h2><p>控制空調、查看室內環境，在這裡一次完成。</p></div><span id="connection" class="badge offline" role="status">連線中</span></section>
 <div class="disconnected-note">裝置連線中斷，畫面保留最後資料；重新連線後會自動更新。</div>
 <section class="stats" aria-label="室內環境"><div class="stat"><div class="label">室內溫度</div><strong><span id="temperature">—</span><small>°C</small></strong></div><div class="stat"><div class="label">相對濕度</div><strong><span id="humidity">—</span><small>%</small></strong></div><div class="stat network"><div class="label">目前網路</div><strong id="network-name">讀取中</strong><div id="network-address" class="sub">等待裝置資訊</div><a id="local-address" class="sub" hidden></a></div></section>
 <div class="grid"><section id="control" class="card climate"><div class="card-head"><h3>空調控制</h3><span id="mode-label" class="badge">等待狀態</span></div><div class="dial"><div class="label">設定溫度</div><div class="setpoint"><button class="round" id="temp-down" aria-label="降低一度" disabled>−</button><strong id="setpoint">—</strong><span class="unit">°C</span><button class="round" id="temp-up" aria-label="提高一度" disabled>＋</button></div><div id="known" class="label">請先完成遙控器配對</div></div><div id="modes" class="mode-row" aria-label="空調模式"></div><div class="control-row"><label for="fan">風速</label><select id="fan" disabled><option value="Auto">自動</option><option value="Low">低速</option><option value="Medium">中速</option><option value="High">高速</option></select></div><p class="footnote">依紅外指令與遙控訊號更新，實際運轉請以冷氣為準。</p></section>
 <section id="pairing" class="card"><div class="card-head"><h3>遙控器配對</h3><span class="index">REMOTE SETUP</span></div><div id="status" class="status-box" role="status" aria-live="polite">等待裝置狀態…</div><div class="detail-line"><span>目前匹配</span><strong id="match">—</strong></div><div class="buttons"><button class="primary" data-button="Pair" disabled>開始配對</button><button data-button="NextMatch" disabled>下一個匹配</button><button data-button="CancelPair" disabled>取消配對</button></div><p class="hint">使用原有碼庫配對時，設為冷房 25°C 並對準接收頭按風速鍵。已建檔的型號可發送任一收錄的完整設定或獨立關機碼。</p><p class="pair-learn-link">找不到匹配？ <a href="/learn/">為這個型號建立碼庫 →</a></p></section>
 <section id="wifi" class="card"><div class="card-head"><h3>Wi-Fi 連線</h3><span class="index">NETWORK</span></div><p class="hint">Wi-Fi 預設開啟。尚未儲存網路時，每次開機都會立即開啟配網熱點，15 分鐘內未完成配網就會關閉。已儲存網路時，開機直接連線，不開熱點。連按 SW2 三下可關閉或重新開啟 Wi-Fi，重啟後仍保留設定。連按十下可暫時開啟熱點，設定 2.4 GHz 網路。</p><form id="wifi-form"><label for="wifi-list">找到的網路</label><div class="field-row"><select id="wifi-list"><option value="">讀取網路清單…</option></select><button id="wifi-refresh" type="button">重新讀取</button></div><label for="ssid">Wi-Fi 名稱</label><input id="ssid" name="ssid" autocomplete="off" placeholder="輸入完整的 Wi-Fi 名稱" required maxlength="32"><label for="psk">Wi-Fi 密碼</label><div class="field-row"><input id="psk" name="psk" type="password" autocomplete="new-password" placeholder="輸入密碼；開放網路可留空" maxlength="64"><button id="show-password" type="button" aria-label="顯示密碼">顯示</button></div><div class="buttons"><button class="primary" id="wifi-save" type="submit">儲存並連線</button></div><div id="wifi-message" class="form-message" role="status"></div></form><p class="hint">更換網路時頁面可能暫時離線。連線完成後，請使用裝置的新 IP 開啟此頁。</p></section>
 <section id="matter" class="card"><div class="card-head"><h3>加入 Matter 家庭</h3><span class="index">CONNECTED HOME</span></div><div id="matter-status" class="status-box" role="status">讀取配對視窗狀態…</div><div class="buttons"><button data-button="MatterPair" disabled>開放配對 15 分鐘</button><button class="danger" data-button="ClearMatterFabrics" disabled>清除 Matter 家庭配對</button></div><p id="matter-joined-note" class="hint" hidden>已加入家庭，配對碼已隱藏。需要新增家庭時，按「開放配對 15 分鐘」，或從原家庭 App 分享。</p><div class="matter-content qr-layout" hidden><div id="qr" class="qr-wrap" aria-label="Matter 配對 QR 碼">等待配對碼</div><div class="matter-copy"><h4>掃描即可開始配對</h4><p>尚未加入家庭時會自動開放配對。先讓裝置與家庭中樞連上同一網路，再從支援 Matter 的 App 加入裝置。</p><div class="label">手動配對碼</div><div id="manual-code" class="manual-code">—</div><button id="copy-code" disabled>複製配對碼</button></div></div><details class="qr-extra" hidden><summary>查看 QR 碼內容</summary><code id="qr-text">等待裝置提供</code></details><p class="footnote">空調包含風速調整能力；App 是否顯示控制項目取決於平台支援。QR 碼於此頁離線產生。</p></section><section id="mijia" class="card"><div class="card-head"><h3>米家 12G 模組</h3><span class="index">MIJIA · BLE MESH</span></div><div id="mijia-status" class="status-box" role="status">等待模組狀態…</div><details><summary>串口診斷</summary><p id="mijia-diagnostic" class="hint" style="overflow-wrap:anywhere">等待診斷資料…</p></details><div class="detail-line"><span>最近 30 秒有有效串口回覆</span><strong id="mijia-response">—</strong></div><div class="buttons"><button data-button="MijiaPair" disabled>米家模組開始配網</button></div><p class="hint">顯示「待配網」時，可用米家 App 新增裝置。未入網的 12G 模組連續回報配網逾時後，控制器會自動重開配網。已加入家庭時，請勿按上方按鈕。</p><p class="footnote">串口安靜不代表米家離線。控制設定共用；紅外無法確認冷氣實際執行。此介面提供開關、模式、溫度與風速。</p></section></div>
 <details class="advanced"><summary>裝置資訊與維護</summary>
 <section id="temperature-offset">
  <div><div class="card-head"><h3><label for="offset-value">溫度補償</label></h3><div class="label"><span>目前補償</span> <strong id="offset-current">—</strong></div></div>
   <p class="hint" id="offset-help">室溫偏高時輸入負值，偏低時輸入正值。輸入 0 可停用補償，不影響空調設定溫度。</p></div>
  <form id="offset-form">
   <div class="field-row"><button type="button" id="offset-sign" aria-label="切換正負號" title="切換正負號" disabled>±</button>
    <input id="offset-value" type="text" inputmode="decimal" autocomplete="off" aria-describedby="offset-help offset-range offset-message" disabled><span>°C</span>
    <button type="submit" class="primary" id="offset-save" disabled>儲存補償</button></div>
   <p class="hint" id="offset-range">可輸入 −10 至 +10 °C，最多兩位小數。</p>
   <div class="buttons"><button type="button" id="offset-reset" disabled>恢復預設</button><button type="button" id="offset-refresh">重新讀取</button></div>
   <p id="offset-message" role="status"></p>
  </form>
 </section>
 <div id="diagnostics" class="diagnostics"></div><h4>裝置實體與維護</h4><div id="all-entities" class="diagnostics"></div><div class="diag-actions"><button data-button="RecoverReception" disabled>重整紅外接收</button><button data-button="RetryCommunication" disabled>重新檢查通訊</button><button data-button="Restart" disabled>重新啟動</button></div></details>
 <footer><span>BC7215A · ESPHome + Matter + 米家 + BLE</span><span>Gen2 v2.2.29 · 本機控制</span></footer></main><div id="toast" class="toast" role="status"></div>`;
const $ = s => document.querySelector(s);
const entities = new Map();
let connected = false, lastQR = '', toastTimer, pendingTemperature = null;
const modeNames = {off:'關機',cool:'冷房',heat:'暖房',auto:'自動',dry:'除濕',fan_only:'送風'};
const modeIcons = {off:'⏻',cool:'❄',heat:'☀',auto:'↻',dry:'♧',fan_only:'≋'};
for (const [key,label] of Object.entries(modeNames)) {
  const btn=document.createElement('button');btn.dataset.mode=key;btn.disabled=true;
  btn.innerHTML=`<span aria-hidden="true">${modeIcons[key]}</span>${label}`;
  btn.onclick=()=>climateCommand({mode:key});$('#modes').append(btn);
}
function domainOf(e){return e.domain || e.id.split(/[/-]/,1)[0];}
function find(suffix,domain) {
  return [...entities.values()].find(e=>(!domain||domainOf(e)===domain)&&
    ((e.name||'').endsWith('_'+suffix)||e.id.toLowerCase().endsWith('_'+suffix.toLowerCase())));
}
function textValue(suffix,domain='text_sensor'){const e=find(suffix,domain);return e?.state??'—';}
function enabled(suffix){const e=find(suffix,'binary_sensor');return e?.value===true||e?.value===1||String(e?.state).toLowerCase()==='on';}
function climate(){return [...entities.values()].find(e=>domainOf(e)==='climate');}
function numeric(v,digits=1){const n=parseFloat(v);return Number.isFinite(n)?n.toFixed(digits):'—';}
function toast(message){UI.put($('#toast'),message);clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').textContent='',4500);}
function path(e){const i=e.id.includes('/')?e.id.indexOf('/'):e.id.indexOf('-');return '/'+e.id.slice(0,i)+'/'+encodeURIComponent(e.id.slice(i+1));}
async function send(e,action,params={}){
  if(!connected||!e){toast('裝置尚未連線，請稍後再試');return false;}
  try{const query=new URLSearchParams(params);const r=await fetch(path(e)+'/'+action+(query.size?'?'+query:''),{method:'POST',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();return true;}
  catch{toast('指令未成功送達，請確認連線後再試');return false;}
}
async function climateCommand(params){if(await send(climate(),'set',params))toast('指令已送達，等待裝置狀態更新');}
$('#temp-down').onclick=()=>changeTemp(-1);$('#temp-up').onclick=()=>changeTemp(1);
function changeTemp(delta){const c=climate();if(!c)return;const base=pendingTemperature??parseFloat(c.target_temperature);if(!Number.isFinite(base))return;pendingTemperature=Math.max(16,Math.min(30,base+delta));$('#setpoint').textContent=pendingTemperature;const target=pendingTemperature;climateCommand({target_temperature:target});setTimeout(()=>{if(pendingTemperature===target){pendingTemperature=null;render();}},3000);}
$('#fan').onchange=e=>climateCommand({fan_mode:e.target.value});
function confirmAction(suffix){
  if(suffix==='MijiaPair')return confirm(UI.t('讓米家模組進入配網模式？既有米家連線可能中斷。ESPHome、Matter 與冷氣配對資料會保留。'));
  if(suffix==='ClearMatterFabrics')return confirm(UI.t('清除所有 Matter 家庭配對？Apple 家庭等控制器將無法繼續控制，需要重新加入。Wi-Fi 與冷氣配對會保留。'));
  return suffix!=='Restart'||confirm(UI.t('重新啟動空調遙控器？'));
}
document.querySelectorAll('[data-button]').forEach(btn=>btn.onclick=async()=>{
  if(!confirmAction(btn.dataset.button))return;
  if(await send(find(btn.dataset.button,'button'),'press'))toast(btn.dataset.button==='MijiaPair'?'米家配網請求已送達，請查看模組狀態':'操作已送達，請查看遙控器配對狀態');
});
function setConnection(value){connected=value;UI.put($('#connection'),value?'裝置已連線':'連線中斷');$('#connection').classList.toggle('offline',!value);document.body.classList.toggle('is-offline',!value);render();}
const wechatCard=document.createElement('section');
wechatCard.className='card';wechatCard.id='wechat';
wechatCard.innerHTML='<div class="card-head"><h3>微信小程式</h3><span class="index">BLE</span></div>'+
  '<p id="wc-hint" role="status"></p>'+
  '<div class="detail-line"><span>微信藍牙</span><strong id="wc-power">固定低功率 · −6 dBm</strong></div>'+
  '<p class="hint">藍牙全天開啟，附近任何手機都能發起配對，無需按鍵。請在可信環境使用。</p>';
$('#matter').before(wechatCard);
const powerCard=document.createElement('section');
powerCard.className='card radio-card';powerCard.id='radio';
powerCard.innerHTML='<div class="card-head"><h3>無線發射功率</h3><span class="index">TX POWER</span></div>'+
  '<form id="radio-form"><div class="radio-grid">'+
  '<label>Wi-Fi<select id="radio-wifi" disabled><option value="0">低 · 11 dBm</option><option value="1" selected>中 · 15 dBm</option><option value="2">高 · 20 dBm</option></select></label>'+
  '</div><p class="hint">Wi-Fi 預設為中功率（上限 15 dBm）。調整此設定不影響微信藍牙或米家 12G。</p>'+
  '<div class="buttons"><button type="submit" class="primary" id="radio-save" disabled>儲存功率</button><button type="button" id="radio-refresh">重新讀取</button></div>'+
  '<p id="radio-message" role="status" aria-live="polite"></p></form>';
wechatCard.after(powerCard);
const ledCard=document.createElement('section');
ledCard.id='led';ledCard.className='card';
ledCard.innerHTML='<div class="card-head"><h3>LED 亮度</h3><span class="index">STATUS LED</span></div>'+
  '<form id="led-form"><fieldset id="led-options" disabled><legend>Wi-Fi／米家燈與 IR 燈</legend><div class="led-levels">'+
  [0,10,25,50,100].map(n=>'<label><input type="radio" name="level" value="'+n+'"><span>'+(n?n+'%':'關閉')+'</span></label>').join('')+
  '</div></fieldset><p class="hint">預設 25%。配對時，對應的燈會暫時使用 100% 亮度，即使平時設為關閉。白色電源燈亮度固定。</p>'+
  '<div class="buttons"><button type="submit" class="primary" id="led-save" disabled>儲存亮度</button><button type="button" id="led-refresh">重新讀取</button></div>'+
  '<p id="led-message" role="status" aria-live="polite"></p></form>';
powerCard.after(ledCard);
const initRemoteChecks=addRemoteChecks();
UI.mount();
initRemoteChecks();
let powerBusy=false, powerReady=false, savedWifi='';
function powerControls(){
  const disabled=powerBusy||!powerReady;
  $('#radio-wifi').disabled=disabled;
  $('#radio-refresh').disabled=powerBusy;
  $('#radio-save').disabled=disabled||!connected||$('#radio-wifi').value===savedWifi;
}
async function readPower(save=false){
  if(powerBusy)return;
  const wifi=$('#radio-wifi').value;
  const msg=$('#radio-message');
  powerBusy=true; powerControls();
  UI.put(msg,save?'正在儲存…':'');
  try{
    if(save){
      const res=await fetch('/radio/power',{method:'POST',headers:{'X-BC7215-Request':'1','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({wifi,ble:'0'}),signal:AbortSignal.timeout(5000)});
      if(!res.ok||!(await res.json()).accepted)throw Error();
    }
    for(let i=0;i<8;i++){
      if(save||i)await new Promise(resolve=>setTimeout(resolve,250));
      const response=await fetch('/radio/power',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      if(!response.ok)throw Error();
      const p=await response.json();
      if(p.busy)continue;
      if(![0,1,2].includes(p.wifi)||p.ble!==0)throw Error();
      if(save&&(p.error||String(p.wifi)!==wifi))throw Error();
      savedWifi=$('#radio-wifi').value=String(p.wifi);
      powerReady=true;
      UI.put(msg,p.apply_error?'已儲存，無線功率尚未套用。請重啟後再檢查。':save?'已儲存 Wi-Fi 功率。':'');
      return;
    }
    throw Error();
  }catch{
    powerReady=false;
    UI.put(msg,save?'無法確認儲存結果，請重新讀取功率。':'無法取得功率，請確認連線後重新讀取。');
  }finally{powerBusy=false;powerControls();}
}
$('#radio-refresh').onclick=()=>readPower();
$('#radio-form').onchange=()=>{UI.put($('#radio-message'),'');powerControls();};
$('#radio-form').onsubmit=e=>{e.preventDefault();if(!$('#radio-save').disabled)readPower(true);};
readPower();
const levels=$('#led-form').elements.namedItem('level');
let ledBusy=false, savedLevel=null;
function ledControls(){
  $('#led-options').disabled=ledBusy||savedLevel===null;
  $('#led-refresh').disabled=ledBusy;
  $('#led-save').disabled=ledBusy||!connected||savedLevel===null||levels.value===savedLevel;
}
async function readLed(save=false){
  if(ledBusy)return;
  const requested=levels.value;
  const msg=$('#led-message');
  ledBusy=true;ledControls();
  UI.put(msg,save?'正在儲存…':'正在讀取亮度…');
  try{
    if(save){
      const result=await fetch('/panel/brightness',{method:'POST',headers:{'X-BC7215-Request':'1','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({level:requested}),signal:AbortSignal.timeout(5000)});
      if(!result.ok||!(await result.json()).accepted)throw Error();
    }
    for(let attempt=0;attempt<8;attempt++){
      if(save||attempt)await new Promise(resolve=>setTimeout(resolve,200));
      const response=await fetch('/panel/brightness',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(data.busy)continue;
      if(![0,10,25,50,100].includes(data.level))throw Error();
      if(save&&(data.error||String(data.level)!==requested))throw Error();
      savedLevel=String(data.level);levels.value=savedLevel;
      UI.put(msg,save?'已儲存亮度，重新開機後仍會保留。':'');
      return;
    }
    throw Error();
  }catch{
    savedLevel=null;
    UI.put(msg,save?'無法確認儲存結果，請重新讀取亮度。':'無法取得亮度，請確認連線後重新讀取。');
  }finally{ledBusy=false;ledControls();}
}
$('#led-refresh').onclick=()=>readLed();
$('#led-form').onchange=()=>{UI.put($('#led-message'),'');ledControls();};
$('#led-form').onsubmit=e=>{e.preventDefault();if(!$('#led-save').disabled)readLed(true);};
readLed();
const offsetField=$('#offset-value'),offsetMsg=$('#offset-message'),offsetURL='/sensor/temperature-offset';
let offsetBusy=false,offsetSaved=null,offsetDefault=null;
const validOffset=n=>Number.isInteger(n)&&Math.abs(n)<=1000;
const offsetText=()=>offsetField.value.trim().replace(/[−－]/g,'-').replace('＋','+').replace(/[,，．]/g,'.');
function offsetCenti(){
  const text=offsetText();
  if(!/^[+-]?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(text))return null;
  const n=Math.round(Number(text)*100);
  return validOffset(n)?n:null;
}
function offsetControls(){
  const locked=offsetBusy||offsetSaved===null, centi=offsetCenti();
  offsetField.disabled=$('#offset-sign').disabled=locked;
  $('#offset-refresh').disabled=offsetBusy;
  $('#offset-reset').disabled=locked||centi===offsetDefault;
  $('#offset-save').disabled=locked||!connected||centi===null||centi===offsetSaved;
}
function offsetEdit(){
  const invalid=offsetCenti()===null;
  offsetField.setAttribute('aria-invalid',String(invalid));
  UI.put(offsetMsg,'');
  offsetControls();
}
async function readOffset(save=false){
  const wanted=offsetCenti();
  if(offsetBusy||(save&&($('#offset-save').disabled||wanted===null)))return;
  offsetBusy=true;offsetControls();
  UI.put(offsetMsg,save?'正在儲存…':'正在讀取溫度補償…');
  try{
    if(save){
      const res=await fetch(offsetURL,{method:'POST',headers:{'X-BC7215-Request':'1','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({centi:String(wanted)}),signal:AbortSignal.timeout(5000)});
      if(!res.ok||(await res.json()).accepted!==true)throw Error();
    }
    for(let n=0;n<8;n++){
      if(save||n)await new Promise(resolve=>setTimeout(resolve,200));
      const res=await fetch(offsetURL,{cache:'no-store',signal:AbortSignal.timeout(5000)});
      if(!res.ok)throw Error();
      const {centi,default_centi,busy,error}=await res.json();
      if(busy===1)continue;
      if(busy!==0||![0,1].includes(error)||!validOffset(centi)||!validOffset(default_centi))throw Error();
      if(save&&(error||centi!==wanted))throw Error();
      offsetSaved=centi;offsetDefault=default_centi;
      offsetField.value=(centi/100).toFixed(2);
      offsetField.removeAttribute('aria-invalid');
      $('#offset-current').textContent=offsetField.value+' °C';
      UI.put(offsetMsg,save?'已儲存溫度補償，重新開機後仍會保留。':'');
      return;
    }
    throw Error();
  }catch{
    offsetSaved=null;
    $('#offset-current').textContent='—';
    UI.put(offsetMsg,save?'無法確認儲存結果，請重新讀取溫度補償。':'無法讀取溫度補償，請確認連線後重新讀取。');
  }finally{offsetBusy=false;offsetControls();}
}
offsetField.oninput=offsetEdit;
$('#offset-sign').onclick=()=>{
  const s=offsetText();
  offsetField.value=s.startsWith('-')?s.slice(1):'-'+s.replace(/^\+/,'');
  offsetEdit();offsetField.focus();
};
$('#offset-reset').onclick=()=>{
  offsetField.value=(offsetDefault/100).toFixed(2);offsetEdit();
  if(offsetDefault!==offsetSaved)UI.put(offsetMsg,'已填入預設值，按「儲存補償」套用。');
};
$('#offset-refresh').onclick=()=>readOffset();
$('#offset-form').onsubmit=e=>{e.preventDefault();readOffset(true);};
const maintenance=$('details.advanced');
maintenance.addEventListener('toggle',()=>{
  // Preserve edits across collapse and reopen. Retry on the next open if a read failed.
  if(maintenance.open&&offsetSaved===null&&!offsetBusy)readOffset();
});
function render(){
  powerControls();ledControls();offsetControls();
  const wc=find('WeChatBLE','binary_sensor'), active=enabled('WeChatBLE');
  UI.put($('#wc-hint'),!connected||!wc?'等待裝置狀態':active?'開放中，請搜尋 BCAC- 開頭的主機':'藍牙暫時無法使用');
  const c=climate(),paired=enabled('Paired'),status=textValue('Status');
  $('#temperature').textContent=numeric(find('Temperature','sensor')?.value??c?.current_temperature);
  $('#humidity').textContent=numeric(find('Humidity','sensor')?.value??c?.current_humidity);
  if(textValue('SSID')==='—')UI.put($('#network-name'),'備用 AP／等待連線');
  else $('#network-name').textContent=textValue('SSID');
  $('#network-address').textContent=([...entities.values()].find(e=>domainOf(e)==='text_sensor'&&(e.name||'').startsWith('IP位址'))?.state)||location.hostname;
  UI.put($('#status'),status==='—'?'等待裝置狀態…':status);UI.put($('#match'),textValue('Match'));
  UI.put($('#known'),!paired?'請先完成遙控器配對':enabled('StateKnown')?'已同步最後有效狀態':'狀態尚未確認；請觀察冷氣或用原廠遙控器同步');
  const mode=String(c?.mode||'').toLowerCase();UI.put($('#mode-label'),modeNames[mode]||'等待狀態');
  if(pendingTemperature===null)$('#setpoint').textContent=numeric(c?.target_temperature,0);
  $('#temp-down').disabled=$('#temp-up').disabled=$('#fan').disabled=!connected||!paired||!c;
  document.querySelectorAll('[data-mode]').forEach(b=>{b.disabled=!connected||!paired||!c;b.classList.toggle('selected',b.dataset.mode===mode);b.setAttribute('aria-pressed',b.dataset.mode===mode);});
  if(c?.fan_mode){const option=[...$('#fan').options].find(o=>o.value.toLowerCase()===String(c.fan_mode).toLowerCase());if(option)$('#fan').value=option.value;}
  document.querySelectorAll('[data-button]').forEach(b=>b.disabled=!connected||!find(b.dataset.button,'button'));
  const qrEntity=[...entities.values()].find(e=>(e.name||'').includes('Matter配對碼')||e.id.includes('matter_pei_dui_ma'));
  const manual=[...entities.values()].find(e=>(e.name||'').includes('Matter手動配對碼')||e.id.includes('matter_shou_dong_pei_dui_ma'));
  UI.put($('#mijia-status'),textValue('MijiaStatus')==='—'?'尚未收到米家模組狀態':textValue('MijiaStatus'));
  $('#mijia-diagnostic').textContent=textValue('MijiaDiagnostic');
  const recent=find('MijiaRecentResponse','binary_sensor');
  UI.put($('#mijia-response'),!connected?'管理頁離線':!recent?'等待資料':enabled('MijiaRecentResponse')?'有':'無（不代表米家離線）');
  const matterStatus=textValue('MatterStatus');
  const fabricMatch=matterStatus.match(/配對紀錄\s*(\d+)\s*組/);
  const fabricCount=fabricMatch?Number(fabricMatch[1]):null;
  const showCodes=fabricCount===0 || (fabricCount!==null && matterStatus.includes("手動15分鐘"));
  UI.put($('#matter-status'),matterStatus==='—'?'正在讀取 Matter 狀態；未配對時將自動開放掃碼':matterStatus);
  $('#matter .qr-layout').hidden=!showCodes;
  $('#matter .qr-extra').hidden=!showCodes;
  $('#matter-joined-note').hidden=!(fabricCount>0)||showCodes;
  $('#matter [data-button="MatterPair"]').hidden=false;
  const code=showCodes?String(qrEntity?.state||''):'';if(code)$('#qr-text').textContent=code;else UI.put($('#qr-text'),'等待裝置提供');
  $('#manual-code').textContent=showCodes?(manual?.state||'—'):'—';$('#copy-code').disabled=!showCodes||!/^\d{11}$|^\d{21}$/.test((manual?.state||'').replace(/[-\s]/g,''));
  if(!showCodes){$('#qr').replaceChildren();lastQR='';}
  if(code.startsWith('MT:')&&code!==lastQR){try{drawQR(code);lastQR=code;}catch{UI.put($('#qr'),'QR 碼產生失敗，請使用手動碼');}}
  renderAllEntities();
  const names=[['PairingID','配對資料識別碼'],['LibraryVersion','碼庫版本'],['BSSID','Wi-Fi 基地台']];
  const diagnostics=$('#diagnostics');diagnostics.replaceChildren();
  for(const [suffix,label] of names){const row=document.createElement('div');row.className='detail-line';const l=document.createElement('span'),v=document.createElement('strong');UI.put(l,label);UI.put(v,textValue(suffix));row.append(l,v);diagnostics.append(row);}
}
function renderAllEntities(){
  const root=$('#all-entities');
  for(const e of entities.values()){
    if((e.name||'').includes('Matter配對碼')||(e.name||'').includes('Matter手動配對碼'))continue; // Codes live only in the conditional Matter card.
    if(domainOf(e)==='light')continue; // Internal pairing LED is not a user control.
    let row=[...root.children].find(r=>r.dataset.entity===e.id);
    if(!row){row=document.createElement('div');row.className='detail-line';row.dataset.entity=e.id;
      const label=document.createElement('span');UI.put(label,e.name||e.id);row.append(label);
      const control=document.createElement(domainOf(e)==='button'?'button':'strong');row.append(control);root.append(row);
      if(domainOf(e)==='button'){UI.put(control,'執行');control.onclick=async()=>{if(!confirmAction((e.name||'').split('_').pop()))return;if(await send(e,'press'))toast('操作已送達，請查看運作狀態');};}
    }
    if(domainOf(e)==='button')row.lastChild.disabled=!connected;
    else if (['Status','Match','MatterStatus','MijiaStatus','LearnedInfo','PairingID','LibraryVersion'].some(key=>(e.name||'').endsWith('_'+key))) UI.put(row.lastChild,e.state??'—');
    else row.lastChild.textContent=e.state??'—';
  }
}
function drawQR(text){const q=qrcodegen.QrCode.encodeText(text,qrcodegen.QrCode.Ecc.MEDIUM);const scale=6,border=4;const canvas=document.createElement('canvas');canvas.width=canvas.height=(q.size+border*2)*scale;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Matter 配對 QR 碼');const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000';for(let y=0;y<q.size;y++)for(let x=0;x<q.size;x++)if(q.getModule(x,y))ctx.fillRect((x+border)*scale,(y+border)*scale,scale,scale);$('#qr').replaceChildren(canvas);}
$('#copy-code').onclick=async()=>{const code=$('#manual-code').textContent.replace(/[-\s]/g,'');try{if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(code);else{const box=document.createElement('textarea');box.value=code;document.body.append(box);box.select();const ok=document.execCommand('copy');box.remove();if(!ok)throw Error();}toast('已複製 Matter 配對碼');}catch{toast('請長按手動配對碼以複製');}};
async function loadNetworks(){const btn=$('#wifi-refresh');btn.disabled=true;try{const r=await fetch('/provision/config',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();const data=await r.json();if(data.local_url){const a=$('#local-address');a.href=data.local_url;a.textContent=data.local_url;a.hidden=false;}const list=$('#wifi-list');list.replaceChildren(UI.option('選擇網路，或在下方手動輸入',''));const seen=new Set();for(const ap of (data.aps||[]).sort((a,b)=>b.rssi-a.rssi)){if(!ap.ssid||seen.has(ap.ssid))continue;seen.add(ap.ssid);list.add(new Option(ap.ssid+' · '+ap.rssi+' dBm',ap.ssid));}if(!seen.size)UI.put(list.options[0],'清單暫無網路，請在下方輸入名稱');}catch{UI.put($('#wifi-message'),'無法讀取網路清單；請確認裝置連線。');}finally{btn.disabled=false;}}
$('#wifi-refresh').onclick=loadNetworks;$('#wifi-list').onchange=e=>{if(e.target.value)$('#ssid').value=e.target.value;};
$('#show-password').onclick=()=>{const show=$('#psk').type==='password';$('#psk').type=show?'text':'password';UI.setAttribute($('#show-password'),'aria-label',show?'隱藏密碼':'顯示密碼');UI.put($('#show-password'),show?'隱藏':'顯示');};
$('#wifi-form').onsubmit=async e=>{e.preventDefault();const ssid=$('#ssid').value,psk=$('#psk').value;if(new TextEncoder().encode(ssid).length>32){UI.put($('#wifi-message'),'Wi-Fi 名稱長度超過限制。');return;}if(psk&&new TextEncoder().encode(psk).length<8){UI.put($('#wifi-message'),'Wi-Fi 密碼至少需要 8 個字元。');return;}$('#wifi-save').disabled=true;UI.put($('#wifi-message'),'正在儲存…');try{const r=await fetch('/provision/save',{method:'POST',headers:{'X-BC7215-Request':'1','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({ssid,psk}),signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();$('#psk').value='';UI.put($('#wifi-message'),'設定已送達，正在嘗試連線（尚未確認成功）。\n若備用 AP 消失，請回到家中網路並開啟裝置的新 IP。');}catch{UI.put($('#wifi-message'),'未能確認儲存結果，請確認裝置連線後重試。');}finally{$('#wifi-save').disabled=false;}};
const events=new EventSource('/events');events.onopen=()=>setConnection(true);events.onerror=()=>setConnection(false);
events.addEventListener('state',event=>{try{const data=JSON.parse(event.data);if(!data.id)return;entities.set(data.id,{...entities.get(data.id),...data});if(domainOf(data)==='climate'&&Number(data.target_temperature)===pendingTemperature)pendingTemperature=null;render();}catch{toast('收到無法解析的裝置資料，等待下一次更新');}});
events.addEventListener('ping',()=>{if(!connected)setConnection(true);});
loadNetworks();render();
}

// Dedicated device-local remote commissioning page. The dashboard has its own entry point.
function initLearningPage() {
  const el = id => document.getElementById(id);
  const modes = ['自動', '冷房', '暖房', '除濕', '送風'];
  const fans = ['自動風', '低風', '中風', '高風'];
  const modeApi = ['auto', 'cool', 'heat', 'dry', 'fan_only'];
  const fanApi = ['Auto', 'Low', 'Medium', 'High'];
  const validId = /^[a-z0-9][a-z0-9._-]{0,63}$/;
  const rows = input => input.map((name, i) =>
    `<label><input type="checkbox" value="${i}">${name}</label>`).join('');
  const options = labels => labels.map((name, i) => `<option value="${i}">${name}</option>`).join('');
  const heading = (number, title) => `<h2><span class="step-number">${number}</span>${title}</h2>`;

  document.title = '遙控器型號學碼 · BC7215A';
  if (!document.querySelector('meta[name=viewport]')) {
    const meta = document.createElement('meta');
    meta.name = 'viewport'; meta.content = 'width=device-width,initial-scale=1';
    document.head.append(meta);
  }
  document.querySelector('esp-app').innerHTML = `<main id="learning" class="learn-page">
    <header><a href="/">← 返回空調控制</a><span id="connection" class="badge offline" role="status">連線中</span></header>
    <h1>為遙控器型號建立碼庫</h1>
    <p id="learn-ir-fault" class="status-box" role="status" hidden>模塊網頁已連線，BC7215A 紅外控制器尚未就緒。請查看下方運作狀態；若顯示 UART 沒有回覆，請檢查紅外板供電、共地及收發線，再到控制首頁的「裝置資訊與維護」按「重新檢查通訊」。</p>
    <p class="learn-intro">用一台模塊依序收錄原遙控器的完整設定。實測後，下載碼包交給韌體開發者，讓後續生產的模塊也能配對這個型號。</p>
    <section id="learn-identify" class="learn-step">${heading(1, '確認手上的遙控器')}
      <div class="learn-range"><label>品牌與遙控器型號<input id="learn-name" maxlength="64" placeholder="照遙控器背面或電池蓋上的標示填寫"></label>
      <label>固定型號識別<input id="learn-remote-id" maxlength="64" autocapitalize="none" spellcheck="false" placeholder="例如 ac-rm23"></label></div>
      <p class="hint">型號識別請用小寫英文字母或數字開頭，可含連字號、底線或小數點。同一型號以後沿用相同識別。</p>
      <label id="learn-adoption" class="check-confirm" hidden><input id="learn-adopt" type="checkbox">我已核對本機所有舊樣本，都來自手上這個型號。</label>
      <p id="learn-identity-status" class="hint" role="status"></p>
      <div class="buttons"><button id="learn-identify-next" class="primary" disabled>確認型號</button><button id="learn-edit-model" hidden>編輯型號資料</button></div>
    </section>
    <section id="learn-capabilities" class="learn-step">${heading(2, '選擇這個型號實際支援的設定')}
      <fieldset id="learn-mode-capabilities"><legend>支援的模式</legend>${rows(modes)}</fieldset>
      <p class="hint">每個模式可分別指定風速及溫度。固定風速只選一項，固定溫度把上下限填成同一值。若遙控器在某模式不顯示溫度，可約定單一代表值（例如 25°C）。</p>
      <div id="learn-by-mode"></div><p id="learn-plan-summary" class="hint"></p>
      <div class="buttons"><button id="learn-plan-next" class="primary" disabled>確認收錄範圍</button><button id="learn-edit-plan" hidden>調整收錄範圍</button></div>
    </section>
    <section id="learn-capture" class="learn-step">${heading(3, '依照提示發送遙控訊號')}
      <p class="hint">準備設定時先遮住模塊的接收頭，調到目標的前一格。對準接收頭短按一次，讓遙控器顯示指定的完整狀態。要重送時，遮住接收頭調回前一格，再對準重做。每組接收兩次，保存成功才會進入下一組。</p>
      <progress id="learn-progress" value="0" max="1" aria-label="收錄進度"></progress>
      <p id="learn-coverage"></p>
      <div class="learn-prompt"><p class="label">本次目標</p><h3 id="learn-target">請先確認型號及收錄範圍</h3>
      <p id="learn-instruction"></p><p id="learn-live-status" role="status" aria-live="polite"></p></div>
      <div class="buttons"><button id="learn-guide-start" class="primary" disabled>開始逐組學碼</button><button id="learn-cancel" disabled>暫停學碼</button></div>
      <p id="learn-summary" class="hint"></p>
    </section>
    <section id="learn-deliver" class="learn-step">${heading(4, '實測冷氣並下載型號碼包')}
      <p class="hint">把模塊的發射頭對準冷氣。先從關機狀態測試開機，再測模式、升降溫、風速，最後連續兩次測關機，確認第二次仍保持關機。可反覆選取下方的已學設定進行實測。</p>
      <label for="learn-test-setting">要實測的設定</label><div class="field-row"><select id="learn-test-setting" disabled></select><button id="learn-test-send" disabled>發送到冷氣</button></div>
      <p id="learn-test-status" role="status" class="hint"></p>
      <label class="check-confirm"><input type="checkbox" id="learn-tested" disabled>我已用這台冷氣實測開關、所選模式、溫度與風速。</label>
      <div class="buttons"><button id="learn-export" class="primary" disabled>下載量產用型號碼包</button><button id="learn-export-samples" disabled>下載目前樣本供分析</button></div>
      <p class="hint">若手邊只有遙控器，或某組訊號一直學不起來，可先把已保存的樣本下載交回專案分析。</p>
      <p id="learn-export-status" class="hint" role="status"></p>
      <p class="learn-handoff">下載後，把 <strong>.bc7215.json</strong> 檔案交回這個專案。開發者會將此型號加入 components 的內建碼庫，重新編譯量產 BIN。新模塊燒錄該 BIN 後，即可配對此型號。</p>
    </section>
    <details id="learn-source-tools" class="learn-step learn-tools"><summary>碼庫管理與單組重學</summary>
      <label for="code-source">目前控制使用的碼庫</label><div class="field-row"><select id="code-source" disabled></select><button id="use-code-source" disabled>使用</button></div>
      <form id="learn-form"><div class="learn-fields">
        <label>電源<select id="learn-power"><option value="1">開機完整設定</option><option value="0">獨立關機</option></select></label>
        <label>模式<select id="learn-mode">${options(modes)}</select></label><label>溫度 °C<input id="learn-temperature" type="number" min="16" max="30" value="25" required></label>
        <label>風速<select id="learn-fan">${options(fans)}</select></label></div><div class="buttons"><button id="learn-start" disabled>重學或新增這一組</button></div></form>
      <div id="learn-slots"></div>
    </details>
    <footer><span>BC7215A</span><span>Gen2 v2.2.29</span></footer></main><div id="toast" class="toast" role="status"></div>`;

  for (const [i, mode] of modes.entries()) {
    const box = document.createElement('div');
    box.id = 'learn-plan-mode-' + i; box.className = 'learn-mode-plan'; box.hidden = true;
    box.innerHTML = `<h3>${mode}</h3>
      <fieldset id="learn-mode-${i}-fans"><legend>風速</legend>${rows(fans)}</fieldset>
      <div class="learn-range"><label>最低溫 °C<input id="learn-mode-${i}-min" type="number" min="16" max="30" value="16"></label>
      <label>最高溫 °C<input id="learn-mode-${i}-max" type="number" min="16" max="30" value="30"></label></div>`;
    box.querySelectorAll('input[type=checkbox]').forEach(input => input.checked = true);
    el('learn-by-mode').append(box);
  }

  let state = null, online = false, busy = false, polling = false;
  let name = '', model = '', plan = null, boundBefore, pendingBind = null;
  let awaiting = null, guiding = false, lastStatus = '', climatePath = '', instruction = '';
  let sourceSignature = '', lastSource, slotSignature = '', testSignature = '', statusEntityId = '', toastTimer;
  const draftKey = id => 'bc7215a.learn-model/1/' + id;
  const modelInput = () => el('learn-remote-id').value.trim();
  const nameInput = () => el('learn-name').value.trim();
  const checked = fieldset => [...el(fieldset).querySelectorAll('input:checked')].map(input => +input.value);
  const off = {power:false, mode:0, temperature:25, fan:0};
  const slotOf = c => c.power ? 1 + ((c.mode * 15 + c.temperature - 16) * 4 + c.fan) : 0;
  const fromSlot = n => n === 0 ? off : {power:true, mode:Math.floor((n - 1) / 60), temperature:16 + Math.floor((n - 1) / 4) % 15, fan:(n - 1) % 4};
  const label = c => c.power ? `開機 · ${modes[c.mode]} ${c.temperature}°C · ${fans[c.fan]}` : '獨立關機';
  const has = (s, slot) => !!(parseInt(s?.slot_bits?.[Math.floor(slot / 4)], 16) & (1 << (slot % 4)));
  const known = () => [...Array(301).keys()].filter(n => has(state, n));
  const bound = () => !!model && state?.remote_id === model;
  const ready = () => online && !!state?.manageable && !busy && !awaiting && !state.learning;
  function toast(message) {
    UI.put(el('toast'),message); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => UI.put(el('toast'),''), 4500);
  }
  function readPlan() {
    const byMode = [];
    for (const mode of checked('learn-mode-capabilities')) {
      const selected = checked(`learn-mode-${mode}-fans`);
      const low = el(`learn-mode-${mode}-min`).valueAsNumber, high = el(`learn-mode-${mode}-max`).valueAsNumber;
      if (!selected.length || !Number.isInteger(low) || !Number.isInteger(high) || low < 16 || high > 30 || low > high) return null;
      byMode.push({mode, fans:selected, temperatures:Array.from({length:high - low + 1}, (_, i) => low + i)});
    }
    return byMode.length ? byMode : null;
  }
  function restorePlan(byMode) {
    const toggles = el('learn-mode-capabilities').querySelectorAll('input');
    toggles.forEach(input => input.checked = false);
    for (const p of byMode || []) {
      if (!Number.isInteger(p.mode) || p.mode < 0 || p.mode >= modes.length || !Array.isArray(p.fans) || !p.temperatures?.length) return false;
      toggles[p.mode].checked = true;
      el(`learn-mode-${p.mode}-fans`).querySelectorAll('input').forEach(input => input.checked = p.fans.includes(+input.value));
      el(`learn-mode-${p.mode}-min`).value = p.temperatures[0];
      el(`learn-mode-${p.mode}-max`).value = p.temperatures[p.temperatures.length - 1];
    }
    return true;
  }
  function curriculum(byMode) {
    if (!byMode) return [];
    const result = [];
    for (const {mode, fans, temperatures} of byMode) for (const fan of fans) for (const temperature of temperatures)
      result.push({power:true, mode, fan, temperature});
    result.push(off); return result;
  }
  function remember() {
    if (model) try { localStorage.setItem(draftKey(model), JSON.stringify({name, plan})); } catch {}
  }
  function syncIdentity() {
    const id = state.remote_id;
    if (pendingBind && id === pendingBind.id) {
      model = id; name = pendingBind.name; pendingBind = null; remember();
      UI.put(el('learn-identity-status'),'型號已確認。'); boundBefore = id; return;
    }
    if (pendingBind && Date.now() > pendingBind.until) {
      pendingBind = null; toast('模塊未確認型號，請核對後再試。');
    }
    if (boundBefore === id) return;
    if (boundBefore !== undefined) {
      awaiting = null; guiding = false; el('learn-tested').checked = false;
    }
    boundBefore = id; name = ''; model = ''; plan = null; pendingBind = null;
    el('learn-remote-id').value = id; el('learn-name').value = ''; el('learn-adopt').checked = false;
    restorePlan(null);
    if (!id) return;
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey(id)));
      if (typeof saved?.name !== 'string' || !saved.name.trim()) return;
      name = saved.name; model = id; el('learn-name').value = name;
      if (Array.isArray(saved.plan) && restorePlan(saved.plan)) plan = readPlan();
    } catch {}
  }
  function render() {
    const identified = bound(), manageable = ready(), active = !!state?.learning || !!awaiting;
    const locked = active || busy || !!pendingBind, existing = !!state?.count;
    const adopting = existing && !state.remote_id;
    const canBind = validId.test(modelInput()) && nameInput() && (!adopting || el('learn-adopt').checked);
    UI.put(el('connection'),online ? '裝置已連線' : state ? '連線中斷' : '等待裝置連線');
    el('connection').classList.toggle('offline', !online);
    el('learn-ir-fault').hidden = !online || !state?.ir_fault;
    el('learn-adoption').hidden = !adopting;
    el('learn-name').readOnly = identified || locked;
    el('learn-remote-id').readOnly = identified || locked || (existing && !!state.remote_id);
    el('learn-identify-next').hidden = identified;
    el('learn-identify-next').disabled = !manageable || !canBind || !!pendingBind;
    el('learn-edit-model').hidden = !identified;
    el('learn-edit-model').disabled = locked || !manageable;
    UI.put(el('learn-identity-status'),identified ? `已確認 ${name}（${model}）。` : adopting ? '模塊已有尚未標記型號的樣本。請核對來源，或在下方碼庫管理逐筆移除。' :
      state?.remote_id ? `模塊已登記型號識別 ${state.remote_id}。填寫品牌與型號後按「確認型號」，即可繼續收錄。` : '一台學習模塊一次收錄一個型號。');
    const modesSelected = checked('learn-mode-capabilities');
    for (const i of modes.keys()) el('learn-plan-mode-' + i).hidden = !modesSelected.includes(i);
    el('learn-capabilities').querySelectorAll('input').forEach(input => input.disabled = !identified || !!plan || locked);
    const provisional = readPlan(), planned = curriculum(plan), missing = planned.filter(c => !has(state, slotOf(c)));
    const learned = planned.length - missing.length, complete = planned.length > 0 && !missing.length && !!state;
    el('learn-plan-next').hidden = !!plan; el('learn-edit-plan').hidden = !plan;
    el('learn-plan-next').disabled = !manageable || !identified || !provisional;
    el('learn-edit-plan').disabled = !manageable || !identified;
    UI.put(el('learn-plan-summary'),provisional ? `預計收錄 ${curriculum(provisional).length} 組，含一組獨立關機。` : '請勾選支援的模式，並為每個模式選擇至少一種風速及有效的溫度範圍。');
    UI.put(el('learn-coverage'),plan && state ? `已保存 ${learned}／${planned.length} 組，尚缺 ${missing.length} 組。` : '確認收錄範圍後顯示進度。');
    el('learn-progress').max = planned.length || 1; el('learn-progress').value = learned;
    const liveSlot = state?.learning && Number.isInteger(state.learning_slot) && state.learning_slot >= 0 ? state.learning_slot : null;
    const current = liveSlot !== null ? fromSlot(liveSlot) : awaiting?.target || missing[0];
    UI.put(el('learn-target'),current ? label(current) : complete ? '收錄範圍已學齊' : '請先確認型號及收錄範圍');
    UI.put(el('learn-instruction'),active && current ?
      current.power ? '每次準備好指定設定後對準接收頭短按。請使用能從關機直接開到這個設定的訊號。' :
      '對準接收頭送出關機指令。準備第二次時先遮住接收頭，把遙控器調回開機，再對準送出關機。' :
      instruction || (complete ? '請在下一步實測冷氣。' : '準備好遙控器後開始；頁面會跳過已保存的設定。'));
    UI.put(el('learn-live-status'),state?.learning ?
      (state.sample_received ? '2／2　請再發送一次相同設定。' : '1／2　請發送指定設定。') + (lastStatus ? ' ' + lastStatus : '') :
      awaiting ? '等待模塊開始接收…' : lastStatus);
    el('learn-guide-start').disabled = !manageable || !identified || !missing.length;
    UI.put(el('learn-guide-start'),learned && missing.length ? '繼續收錄缺少的設定' : '開始逐組學碼');
    el('learn-cancel').disabled = !online || busy || !active;
    UI.put(el('learn-summary'),state ? `本機共保存 ${state.count} 組。重新開啟頁面後，可從缺少的設定繼續。` : '讀取模塊的學碼進度…');
    const testSlots = planned.filter(c => has(state, slotOf(c))).map(slotOf);
    const testKey = testSlots.join(',');
    if (testSignature !== testKey) {
      const prior = el('learn-test-setting').value;
      el('learn-test-setting').replaceChildren(...testSlots.map(n => UI.option(label(fromSlot(n)), String(n))));
      if (prior && testSlots.includes(+prior)) el('learn-test-setting').value = prior;
      testSignature = testKey;
    }
    el('learn-test-setting').disabled = !testSlots.length || !manageable || !identified;
    el('learn-test-send').disabled = el('learn-test-setting').disabled || !climatePath || state?.source !== 1;
    UI.put(el('learn-test-status'),testSlots.length && state?.source !== 1 ? '請先在下方碼庫管理選用「本機學碼庫」，再發送實測。' : '');
    el('learn-tested').disabled = !complete || !identified || locked;
    el('learn-export').disabled = !manageable || !identified || !complete || !el('learn-tested').checked;
    el('learn-export-samples').disabled = !manageable || !identified || !learned;
    const profiles = [{source:0, name:'原有規則碼庫'}, {source:1, name:'本機學碼庫'}, ...(state?.profiles || [])];
    const signature = JSON.stringify(profiles);
    if (sourceSignature !== signature) {
      sourceSignature = signature;
      el('code-source').replaceChildren(...profiles.map(p => p.source < 2 ? UI.option(p.name, String(p.source)) : new Option(p.name, String(p.source))));
      lastSource = undefined;
    }
    if (lastSource !== state?.source) {
      lastSource = state?.source; el('code-source').value = String(lastSource ?? 0);
    }
    el('use-code-source').disabled = el('code-source').disabled = !manageable;
    el('learn-form').querySelectorAll('input,select,button').forEach(input => input.disabled = !identified || !manageable);
    const listKey = `${state?.slot_bits}/${manageable}`;
    if (slotSignature !== listKey) {
      slotSignature = listKey;
      el('learn-slots').replaceChildren(...known().map(n => {
        const row = document.createElement('div'), title = document.createElement('span'), button = document.createElement('button');
        row.className = 'detail-line'; UI.put(title,label(fromSlot(n))); UI.put(button,'移除'); button.disabled = !manageable;
        button.onclick = () => { if (confirm(UI.t(`移除「${label(fromSlot(n))}」的本機樣本？`))) action('delete', {slot:n}); };
        row.append(title, button); return row;
      }));
    }
  }


  const actionLabels = {bind:'確認型號', start:'開始學碼', cancel:'暫停學碼', source:'選用碼庫', delete:'移除樣本'};
  const actionError = document.createElement('p');
  actionError.id = 'learn-action-error'; actionError.setAttribute('role', 'alert');
  function rejectionMessage(endpoint, status) {
    if (status === 400 || status === 422) {
      return {bind:'請核對固定型號識別和舊樣本歸屬選項。', start:'請核對模式、溫度和風速後再試。',
        source:'請重新選擇清單中的碼庫。', delete:'請重新選擇要移除的樣本。'}[endpoint] || '請核對目前的學碼狀態。';
    }
    if (status === 403 || status === 401) return '請直接從模塊首頁進入「遙控器學碼」，再送出操作。';
    if (status === 409) return endpoint === 'bind' ? '模塊忙碌或現有樣本已綁定型號。請核對第一步的型號與樣本歸屬後再試。' :
      '操作與模塊目前的狀態衝突，請核對顯示的型號與學碼進度後再試。';
    if (status === 404 || status === 405) return '請從模塊首頁重新開啟學碼頁，載入與韌體相符的頁面。';
    if (status === 503) return '學碼服務暫時無法使用，請等裝置就緒後再試。';
    return '請先查看模塊目前的型號與學碼進度，再決定是否重試。';
  }
  async function action(endpoint, params, accepted) {
    if (busy || !online) return false;
    const section = document.activeElement?.closest('.learn-step') || el(endpoint === 'bind' ? 'learn-identify' : 'learn-capture');
    actionError.hidden = true;
    busy = true; render();
    try {
      const response = await fetch('/learned/' + endpoint, {
        method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded', 'X-BC7215-Request':'1'},
        body:new URLSearchParams(params), signal:AbortSignal.timeout(8000)
      });
      if (!response.ok) throw Error(`HTTP ${response.status}。${rejectionMessage(endpoint, response.status)}`);
      const reply = await response.json().catch(() => null);
      if (reply?.accepted !== true) throw Error('未收到模塊的操作確認，請先查看目前進度。');
      if (accepted) accepted();
      return true;
    } catch (error) {
      const detail = ['TypeError','TimeoutError','AbortError'].includes(error.name) ?
        '連線中斷或回覆逾時。請等候裝置重新連線，再核對目前進度。' : error.message;
      UI.put(actionError,`${actionLabels[endpoint]}：${detail}`);
      section.append(actionError); actionError.hidden = false; return false;
    } finally { busy = false; render(); }
  }
  async function begin(target, guide) {
    if (!bound() || !ready()) return false;
    if (has(state, slotOf(target)) && !confirm(UI.t(`重新學習「${label(target)}」？保存成功後會取代原樣本。`))) return false;
    const revision = state.revision;
    return action('start', {...target, power:target.power ? 1 : 0, remote_id:model}, () => {
      guiding = guide; awaiting = {target, revision, observed:false, since:Date.now()}; instruction = '';
      el('learn-tested').checked = false; el('learn-export-status').textContent = '';
    });
  }
  el('learn-identify-next').onclick = () => {
    const id = modelInput(), title = nameInput();
    if (!validId.test(id) || !title || (state.count && !state.remote_id && !el('learn-adopt').checked)) return;
    action('bind', {remote_id:id, adopt:el('learn-adopt').checked ? 1 : 0}, () => {
      pendingBind = {id, name:title, until:Date.now()+8000};
      instruction = '';
    });
  };
  el('learn-edit-model').onclick = () => {
    model = ''; name = ''; plan = null; el('learn-tested').checked = false;
    el('learn-export-status').textContent = ''; render(); el('learn-name').focus();
  };
  el('learn-plan-next').onclick = () => {
    if (!bound() || !ready()) return;
    plan = readPlan(); remember(); instruction = ''; render();
    el('learn-capture').scrollIntoView({block:'start'});
  };
  el('learn-edit-plan').onclick = () => {
    plan = null; instruction = ''; el('learn-tested').checked = false;
    el('learn-export-status').textContent = ''; remember(); render();
  };
  el('learn-guide-start').onclick = () => {
    const target = curriculum(plan).find(c => !has(state, slotOf(c)));
    if (target) begin(target, true);
  };
  el('learn-cancel').onclick = () => {
    // Once a start was accepted the device can enter learning between any two polls.
    guiding = false;
    action('cancel', {}, () => {
      awaiting = null; instruction = '已暫停。下次會從尚未保存的設定繼續。';
    });
  };
  el('learn-form').onsubmit = event => {
    event.preventDefault();
    const target = el('learn-power').value === '0' ? off : {
      power:true, mode:+el('learn-mode').value, fan:+el('learn-fan').value, temperature:el('learn-temperature').valueAsNumber
    };
    if (Number.isInteger(target.temperature) && target.temperature >= 16 && target.temperature <= 30)
      begin(target, false);
  };
  el('learn-mode').value = 1;
  el('use-code-source').onclick = () => action('source', {source:el('code-source').value});
  el('learn-test-send').onclick = async () => {
    if (!bound() || !ready() || !climatePath || state.source !== 1 || !el('learn-test-setting').value) return;
    const target = fromSlot(+el('learn-test-setting').value);
    const params = new URLSearchParams(target.power ? {mode:modeApi[target.mode], target_temperature:target.temperature, fan_mode:fanApi[target.fan]} : {mode:'off'});
    busy = true; render();
    try {
      const current = await getConfig();
      if (current.source !== 1 || current.remote_id !== model || current.revision !== state.revision || !current.manageable || !has(current, slotOf(target)))
        throw Error('碼庫已改變，請核對後再實測。');
      const response = await fetch(climatePath + '/set?' + params, {method:'POST', signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw Error('測試指令未送達。');
      toast(`已要求發送「${label(target)}」，請觀察冷氣反應。`);
    } catch (error) { toast(error.message || '無法發送實測指令。'); }
    finally { busy = false; render(); }
  };
  for (const id of ['learn-identify', 'learn-capabilities', 'learn-tested']) el(id).addEventListener('input', render);
  for (const id of ['learn-capabilities', 'learn-adopt', 'learn-tested']) el(id).addEventListener('change', render);

  function exportCaps(plan) {
    const total = name => [...new Set(plan.flatMap(p => p[name]))].sort((a, b) => a - b);
    return {modes:plan.map(p => p.mode), fans:total('fans'), temperatures:total('temperatures'), by_mode:plan};
  }
  async function downloadPack(forProduction) {
    if (!ready() || !bound() || !plan) return;
    const declared = curriculum(plan), revision = state.revision;
    const settings = declared.filter(c => has(state, slotOf(c)));
    if (!settings.length || (forProduction && (settings.length !== declared.length || !el('learn-tested').checked))) return;
    busy = true; render();
    try {
      const codes = [];
      for (const [i, setting] of settings.entries()) {
        UI.put(el('learn-export-status'),`讀取第 ${i+1}／${settings.length} 組…`);
        const response = await fetch('/learned/code?slot='+slotOf(setting), {cache:'no-store', signal:AbortSignal.timeout(8000)});
        if (!response.ok) throw Error('樣本讀取失敗，請確認連線後重新下載。');
        const code = await response.json();
        if (code.power !== setting.power || slotOf(code) !== slotOf(setting) || !Array.isArray(code.segments) || !code.segments.length)
          throw Error('樣本與指定設定不符，請檢查該組樣本。');
        codes.push(code);
      }
      const actual = await getConfig();
      if (actual.remote_id !== model || actual.revision !== revision || actual.slot_bits !== state.slot_bits)
        throw Error('匯出期間碼庫改變，請核對設定後重新下載。');
      const pack = {schema:'bc7215a.learned-library/1', name, remote_id:model, capabilities:exportCaps(plan), appliance_tested:forProduction, codes};
      const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], {type:'application/json'}));
      const link = document.createElement('a');
      link.href = url; link.download = model + (forProduction ? '.bc7215.json' : '.samples.bc7215.json'); link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      UI.put(el('learn-export-status'),forProduction ?
        `已匯出 ${codes.length} 組。請交回 ${link.download}，以便編製內建此型號的量產 BIN。` :
        `已匯出 ${codes.length}／${declared.length} 組待分析樣本。請交回 ${link.download}，並告知缺少或操作異常的設定。`);
    } catch (error) { UI.put(el('learn-export-status'),error.message || '匯出失敗，請重試。'); }
    finally { busy = false; render(); }
  }
  el('learn-export').onclick = () => downloadPack(true);
  el('learn-export-samples').onclick = () => downloadPack(false);
  async function getConfig() {
    const response = await fetch('/learned/config', {cache:'no-store', signal:AbortSignal.timeout(5000)});
    if (!response.ok) throw Error('無法讀取模塊狀態。');
    const config = await response.json();
    if (typeof config.remote_id !== 'string' || !/^[0-9a-f]{76}$/.test(config.slot_bits))
      throw Error('模塊的學碼庫資料無效。');
    return config;
  }
  async function poll() {
    if (polling || busy) return;
    polling = true;
    try {
      const updated = await getConfig();
      if (busy) return;
      if (state && (state.revision !== updated.revision || state.slot_bits !== updated.slot_bits)) {
        el('learn-tested').checked = false;
        el('learn-export-status').textContent = '';
      }
      state = updated; online = true;
      syncIdentity();
      if (awaiting) {
        const targetSlot = slotOf(awaiting.target);
        if (state.learning && state.learning_slot === targetSlot) awaiting.observed = true;
        else if (state.learning || (state.remote_id !== model)) {
          awaiting = null; guiding = false; instruction = '模塊正進行其他操作。請核對型號及進度。';
        } else if (state.revision > awaiting.revision && has(state, targetSlot)) {
          awaiting = null;
          const next = guiding && curriculum(plan).find(c => !has(state, slotOf(c)));
          if (!next || !await begin(next, true)) {
            guiding = false; instruction = next ? '引導已暫停。請從缺少的設定繼續。' : '設定已保存。可在下方實測冷氣反應。';
          }
        } else if (awaiting.observed || Date.now() - awaiting.since > 8000) {
          awaiting = null; guiding = false; instruction = '本次未確認保存。請查看模塊提示，再次開始目前缺少的設定。';
        }
      }
    } catch {
      if (online) instruction = '連線中斷，引導已暫停。重新連線後可繼續缺少的設定。';
      online = false; guiding = false; awaiting = null;
    } finally { polling = false; render(); }
  }
  const events = new EventSource('/events');
  events.addEventListener('state', event => {
    try {
      const entity = JSON.parse(event.data);
      if (/^climate[/-]/.test(entity.id)) {
        const tail = entity.id.slice('climate/'.length);
        climatePath = '/climate/' + encodeURIComponent(tail);
      }
      if (entity.name?.endsWith('運作狀態_Status') || entity.id?.endsWith('運作狀態_Status')) statusEntityId = entity.id;
      if (statusEntityId && entity.id === statusEntityId) {
        lastStatus = entity.state || '';
      }
    } catch {}
  });
  // Wait for the previous poll to settle, even during slow Wi-Fi reconnects.
  // Keep capture feedback prompt; give an unavailable module time to rejoin.
  let retryDelay = 1100;
  async function refresh() {
    await poll();
    retryDelay = online ? 1100 : Math.min(retryDelay * 2, 10000);
    setTimeout(refresh, online && document.hidden && !awaiting && !state?.learning ? 5000 : retryDelay);
  }
  UI.mount();
  render(); refresh();
}
if (/^\/learn\/?$/.test(location.pathname)) initLearningPage();
