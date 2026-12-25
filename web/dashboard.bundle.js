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

// Firmware-local dashboard. No CDN, telemetry, or remote QR service.
if (!/^\/learn\/?$/.test(location.pathname)) {
document.documentElement.lang = 'zh-Hant';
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
 <section id="wifi" class="card"><div class="card-head"><h3>Wi-Fi 連線</h3><span class="index">NETWORK</span></div><p class="hint">選擇家中的 2.4 GHz 網路。開機後 30 秒仍未連線會自動開啟熱點，連線成功或滿 15 分鐘即關閉。需要再開時，連按 SW2 十下。連上後請將手機切回家中網路。</p><form id="wifi-form"><label for="wifi-list">找到的網路</label><div class="field-row"><select id="wifi-list"><option value="">讀取網路清單…</option></select><button id="wifi-refresh" type="button">重新讀取</button></div><label for="ssid">Wi-Fi 名稱</label><input id="ssid" name="ssid" autocomplete="off" placeholder="輸入完整的 Wi-Fi 名稱" required maxlength="32"><label for="psk">Wi-Fi 密碼</label><div class="field-row"><input id="psk" name="psk" type="password" autocomplete="new-password" placeholder="輸入密碼；開放網路可留空" maxlength="64"><button id="show-password" type="button" aria-label="顯示密碼">顯示</button></div><div class="buttons"><button class="primary" id="wifi-save" type="submit">儲存並連線</button></div><div id="wifi-message" class="form-message" role="status"></div></form><p class="hint">更換網路時頁面可能暫時離線。連線完成後，請使用裝置的新 IP 開啟此頁。</p></section>
 <section id="matter" class="card"><div class="card-head"><h3>加入 Matter 家庭</h3><span class="index">CONNECTED HOME</span></div><div id="matter-status" class="status-box" role="status">讀取配對視窗狀態…</div><div class="buttons"><button data-button="MatterPair" disabled>開放配對 15 分鐘</button><button class="danger" data-button="ClearMatterFabrics" disabled>清除 Matter 家庭配對</button></div><p id="matter-joined-note" class="hint" hidden>已加入家庭，配對碼已隱藏。需要新增家庭時，按「開放配對 15 分鐘」，或從原家庭 App 分享。</p><div class="matter-content qr-layout" hidden><div id="qr" class="qr-wrap" aria-label="Matter 配對 QR 碼">等待配對碼</div><div class="matter-copy"><h4>掃描即可開始配對</h4><p>尚未加入家庭時會自動開放配對。先讓裝置與家庭中樞連上同一網路，再從支援 Matter 的 App 加入裝置。</p><div class="label">手動配對碼</div><div id="manual-code" class="manual-code">—</div><button id="copy-code" disabled>複製配對碼</button></div></div><details class="qr-extra" hidden><summary>查看 QR 碼內容</summary><code id="qr-text">等待裝置提供</code></details><p class="footnote">空調包含風速調整能力；App 是否顯示控制項目取決於平台支援。QR 碼於此頁離線產生。</p></section><section id="mijia" class="card"><div class="card-head"><h3>米家 12G 模組</h3><span class="index">MIJIA · BLE MESH</span></div><div id="mijia-status" class="status-box" role="status">等待模組狀態…</div><details><summary>串口診斷</summary><p id="mijia-diagnostic" class="hint" style="overflow-wrap:anywhere">等待診斷資料…</p></details><div class="detail-line"><span>最近 30 秒有有效串口回覆</span><strong id="mijia-response">—</strong></div><div class="buttons"><button data-button="MijiaPair" disabled>米家模組開始配網</button></div><p class="hint">顯示「待配網」時，可用米家 App 新增裝置。未入網的 12G 模組連續回報配網逾時後，控制器會自動重開配網。已加入家庭時，請勿按上方按鈕。</p><p class="footnote">串口安靜不代表米家離線。控制設定共用；紅外無法確認冷氣實際執行。此介面提供開關、模式、溫度與風速。</p></section></div>
 <details class="advanced"><summary>裝置資訊與維護</summary><div id="diagnostics" class="diagnostics"></div><h4>裝置實體與維護</h4><div id="all-entities" class="diagnostics"></div><div class="diag-actions"><button data-button="RecoverReception" disabled>重整紅外接收</button><button data-button="RetryCommunication" disabled>重新檢查通訊</button><button data-button="Restart" disabled>重新啟動</button></div></details>
 <footer><span>BC7215A · ESPHome + Matter + 米家 + BLE</span><span>Gen2 v2.2.7 · 本機控制</span></footer></main><div id="toast" class="toast" role="status"></div>`;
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
function toast(message){$('#toast').textContent=message;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').textContent='',4500);}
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
  if(suffix==='MijiaPair')return confirm('讓米家模組進入配網模式？既有米家連線可能中斷。ESPHome、Matter 與冷氣配對資料會保留。');
  if(suffix==='ClearMatterFabrics')return confirm('清除所有 Matter 家庭配對？Apple 家庭等控制器將無法繼續控制，需要重新加入。Wi-Fi 與冷氣配對會保留。');
  return suffix!=='Restart'||confirm('重新啟動空調遙控器？');
}
document.querySelectorAll('[data-button]').forEach(btn=>btn.onclick=async()=>{
  if(!confirmAction(btn.dataset.button))return;
  if(await send(find(btn.dataset.button,'button'),'press'))toast(btn.dataset.button==='MijiaPair'?'米家配網請求已送達，請查看模組狀態':'操作已送達，請查看遙控器配對狀態');
});
function setConnection(value){connected=value;$('#connection').textContent=value?'裝置已連線':'連線中斷';$('#connection').classList.toggle('offline',!value);document.body.classList.toggle('is-offline',!value);render();}
const wechatCard=document.createElement('section');
wechatCard.className='card';
wechatCard.innerHTML='<div class="card-head"><h3>微信小程式</h3><span class="index">BLE</span></div><p class="hint">開放期間附近的手機可免密碼控制空調。僅在可信環境使用，15 分鐘後自動關閉。</p><div class="buttons"><button id="wc-open" disabled>開放 15 分鐘</button><button id="wc-close" disabled>關閉藍牙控制</button></div><p id="wc-hint" role="status"></p>';
$('#matter').before(wechatCard);
$('#wc-open').onclick=()=>confirm('開放附近手機免密碼控制 15 分鐘？')&&send(find('WeChatBLE','switch'),'turn_on');
$('#wc-close').onclick=()=>send(find('WeChatBLE','switch'),'turn_off');
function render(){
  const wc=find('WeChatBLE','switch'), active=wc?.value===true||String(wc?.state).toLowerCase()==='on';
  $('#wc-open').disabled=!connected||!wc||active;
  $('#wc-close').disabled=!connected||!wc||!active;
  $('#wc-hint').textContent=!connected||!wc?'等待裝置狀態':active?'開放中，請搜尋 BCAC- 開頭的主機':'已關閉';
  const c=climate(),paired=enabled('Paired'),status=textValue('Status');
  $('#temperature').textContent=numeric(find('Temperature','sensor')?.value??c?.current_temperature);
  $('#humidity').textContent=numeric(find('Humidity','sensor')?.value??c?.current_humidity);
  $('#network-name').textContent=textValue('SSID')==='—'?'備用 AP／等待連線':textValue('SSID');
  $('#network-address').textContent=([...entities.values()].find(e=>domainOf(e)==='text_sensor'&&(e.name||'').startsWith('IP位址'))?.state)||location.hostname;
  $('#status').textContent=status==='—'?'等待裝置狀態…':status;$('#match').textContent=textValue('Match');
  $('#known').textContent=!paired?'請先完成遙控器配對':enabled('StateKnown')?'已同步最後有效狀態':'狀態尚未確認；請觀察冷氣或用原廠遙控器同步';
  const mode=String(c?.mode||'').toLowerCase();$('#mode-label').textContent=modeNames[mode]||'等待狀態';
  if(pendingTemperature===null)$('#setpoint').textContent=numeric(c?.target_temperature,0);
  $('#temp-down').disabled=$('#temp-up').disabled=$('#fan').disabled=!connected||!paired||!c;
  document.querySelectorAll('[data-mode]').forEach(b=>{b.disabled=!connected||!paired||!c;b.classList.toggle('selected',b.dataset.mode===mode);b.setAttribute('aria-pressed',b.dataset.mode===mode);});
  if(c?.fan_mode){const option=[...$('#fan').options].find(o=>o.value.toLowerCase()===String(c.fan_mode).toLowerCase());if(option)$('#fan').value=option.value;}
  document.querySelectorAll('[data-button]').forEach(b=>b.disabled=!connected||!find(b.dataset.button,'button'));
  const qrEntity=[...entities.values()].find(e=>(e.name||'').includes('Matter配對碼')||e.id.includes('matter_pei_dui_ma'));
  const manual=[...entities.values()].find(e=>(e.name||'').includes('Matter手動配對碼')||e.id.includes('matter_shou_dong_pei_dui_ma'));
  $('#mijia-status').textContent=textValue('MijiaStatus')==='—'?'尚未收到米家模組狀態':textValue('MijiaStatus');
  $('#mijia-diagnostic').textContent=textValue('MijiaDiagnostic');
  const recent=find('MijiaRecentResponse','binary_sensor');
  $('#mijia-response').textContent=!connected?'管理頁離線':!recent?'等待資料':enabled('MijiaRecentResponse')?'有':'無（不代表米家離線）';
  const matterStatus=textValue('MatterStatus');
  const fabricMatch=matterStatus.match(/配對紀錄\s*(\d+)\s*組/);
  const fabricCount=fabricMatch?Number(fabricMatch[1]):null;
  const showCodes=fabricCount===0 || (fabricCount!==null && matterStatus.includes("手動15分鐘"));
  $('#matter-status').textContent=matterStatus==='—'?'正在讀取 Matter 狀態；未配對時將自動開放掃碼':matterStatus;
  $('#matter .qr-layout').hidden=!showCodes;
  $('#matter .qr-extra').hidden=!showCodes;
  $('#matter-joined-note').hidden=!(fabricCount>0)||showCodes;
  $('#matter [data-button="MatterPair"]').hidden=false;
  const code=showCodes?String(qrEntity?.state||''):'';$('#qr-text').textContent=code||'等待裝置提供';
  $('#manual-code').textContent=showCodes?(manual?.state||'—'):'—';$('#copy-code').disabled=!showCodes||!/^\d{11}$|^\d{21}$/.test((manual?.state||'').replace(/[-\s]/g,''));
  if(!showCodes){$('#qr').replaceChildren();lastQR='';}
  if(code.startsWith('MT:')&&code!==lastQR){try{drawQR(code);lastQR=code;}catch{$('#qr').textContent='QR 碼產生失敗，請使用手動碼';}}
  renderAllEntities();
  const names=[['PairingID','配對資料識別碼'],['LibraryVersion','碼庫版本'],['BSSID','Wi-Fi 基地台']];
  const diagnostics=$('#diagnostics');diagnostics.replaceChildren();
  for(const [suffix,label] of names){const row=document.createElement('div');row.className='detail-line';const l=document.createElement('span'),v=document.createElement('strong');l.textContent=label;v.textContent=textValue(suffix);row.append(l,v);diagnostics.append(row);}
}
function renderAllEntities(){
  const root=$('#all-entities');
  for(const e of entities.values()){
    if((e.name||'').includes('Matter配對碼')||(e.name||'').includes('Matter手動配對碼'))continue; // Codes live only in the conditional Matter card.
    if(domainOf(e)==='light')continue; // Internal pairing LED is not a user control.
    let row=[...root.children].find(r=>r.dataset.entity===e.id);
    if(!row){row=document.createElement('div');row.className='detail-line';row.dataset.entity=e.id;
      const label=document.createElement('span');label.textContent=e.name||e.id;row.append(label);
      const control=document.createElement(domainOf(e)==='button'?'button':'strong');row.append(control);root.append(row);
      if(domainOf(e)==='button'){control.textContent='執行';control.onclick=async()=>{if(!confirmAction((e.name||'').split('_').pop()))return;if(await send(e,'press'))toast('操作已送達，請查看運作狀態');};}
    }
    if(domainOf(e)==='button')row.lastChild.disabled=!connected;
    else row.lastChild.textContent=e.state??'—';
  }
}
function drawQR(text){const q=qrcodegen.QrCode.encodeText(text,qrcodegen.QrCode.Ecc.MEDIUM);const scale=6,border=4;const canvas=document.createElement('canvas');canvas.width=canvas.height=(q.size+border*2)*scale;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Matter 配對 QR 碼');const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000';for(let y=0;y<q.size;y++)for(let x=0;x<q.size;x++)if(q.getModule(x,y))ctx.fillRect((x+border)*scale,(y+border)*scale,scale,scale);$('#qr').replaceChildren(canvas);}
$('#copy-code').onclick=async()=>{const code=$('#manual-code').textContent.replace(/[-\s]/g,'');try{if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(code);else{const box=document.createElement('textarea');box.value=code;document.body.append(box);box.select();const ok=document.execCommand('copy');box.remove();if(!ok)throw Error();}toast('已複製 Matter 配對碼');}catch{toast('請長按手動配對碼以複製');}};
async function loadNetworks(){const btn=$('#wifi-refresh');btn.disabled=true;try{const r=await fetch('/provision/config',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();const data=await r.json();if(data.local_url){const a=$('#local-address');a.href=data.local_url;a.textContent=data.local_url;a.hidden=false;}const list=$('#wifi-list');list.replaceChildren(new Option('選擇網路，或在下方手動輸入',''));const seen=new Set();for(const ap of (data.aps||[]).sort((a,b)=>b.rssi-a.rssi)){if(!ap.ssid||seen.has(ap.ssid))continue;seen.add(ap.ssid);list.add(new Option(ap.ssid+' · '+ap.rssi+' dBm',ap.ssid));}if(!seen.size)list.options[0].textContent='清單暫無網路，請在下方輸入名稱';}catch{$('#wifi-message').textContent='無法讀取網路清單；請確認裝置連線。';}finally{btn.disabled=false;}}
$('#wifi-refresh').onclick=loadNetworks;$('#wifi-list').onchange=e=>{if(e.target.value)$('#ssid').value=e.target.value;};
$('#show-password').onclick=()=>{const show=$('#psk').type==='password';$('#psk').type=show?'text':'password';$('#show-password').textContent=show?'隱藏':'顯示';};
$('#wifi-form').onsubmit=async e=>{e.preventDefault();const ssid=$('#ssid').value,psk=$('#psk').value;if(new TextEncoder().encode(ssid).length>32){$('#wifi-message').textContent='Wi-Fi 名稱長度超過限制。';return;}if(psk&&new TextEncoder().encode(psk).length<8){$('#wifi-message').textContent='Wi-Fi 密碼至少需要 8 個字元。';return;}$('#wifi-save').disabled=true;$('#wifi-message').textContent='正在儲存…';try{const r=await fetch('/provision/save',{method:'POST',headers:{'X-BC7215-Request':'1','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({ssid,psk}),signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();$('#psk').value='';$('#wifi-message').textContent='設定已送達，正在嘗試連線（尚未確認成功）。\n若備用 AP 消失，請回到家中網路並開啟裝置的新 IP。';}catch{$('#wifi-message').textContent='未能確認儲存結果，請確認裝置連線後重試。';}finally{$('#wifi-save').disabled=false;}};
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
  document.documentElement.lang = 'zh-Hant';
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
    <footer><span>BC7215A</span><span>Gen2 v2.2.7</span></footer></main><div id="toast" class="toast" role="status"></div>`;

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
    el('toast').textContent = message; clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el('toast').textContent = '', 4500);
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
      el('learn-identity-status').textContent = '型號已確認。'; boundBefore = id; return;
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
    el('connection').textContent = online ? '裝置已連線' : state ? '連線中斷' : '等待裝置連線';
    el('connection').classList.toggle('offline', !online);
    el('learn-ir-fault').hidden = !online || !state?.ir_fault;
    el('learn-adoption').hidden = !adopting;
    el('learn-name').readOnly = identified || locked;
    el('learn-remote-id').readOnly = identified || locked || (existing && !!state.remote_id);
    el('learn-identify-next').hidden = identified;
    el('learn-identify-next').disabled = !manageable || !canBind || !!pendingBind;
    el('learn-edit-model').hidden = !identified;
    el('learn-edit-model').disabled = locked || !manageable;
    el('learn-identity-status').textContent = identified ? `已確認 ${name}（${model}）。` : adopting ? '模塊已有尚未標記型號的樣本。請核對來源，或在下方碼庫管理逐筆移除。' :
      state?.remote_id ? `模塊已登記型號識別 ${state.remote_id}。填寫品牌與型號後按「確認型號」，即可繼續收錄。` : '一台學習模塊一次收錄一個型號。';
    const modesSelected = checked('learn-mode-capabilities');
    for (const i of modes.keys()) el('learn-plan-mode-' + i).hidden = !modesSelected.includes(i);
    el('learn-capabilities').querySelectorAll('input').forEach(input => input.disabled = !identified || !!plan || locked);
    const provisional = readPlan(), planned = curriculum(plan), missing = planned.filter(c => !has(state, slotOf(c)));
    const learned = planned.length - missing.length, complete = planned.length > 0 && !missing.length && !!state;
    el('learn-plan-next').hidden = !!plan; el('learn-edit-plan').hidden = !plan;
    el('learn-plan-next').disabled = !manageable || !identified || !provisional;
    el('learn-edit-plan').disabled = !manageable || !identified;
    el('learn-plan-summary').textContent = provisional ? `預計收錄 ${curriculum(provisional).length} 組，含一組獨立關機。` : '請勾選支援的模式，並為每個模式選擇至少一種風速及有效的溫度範圍。';
    el('learn-coverage').textContent = plan && state ? `已保存 ${learned}／${planned.length} 組，尚缺 ${missing.length} 組。` : '確認收錄範圍後顯示進度。';
    el('learn-progress').max = planned.length || 1; el('learn-progress').value = learned;
    const liveSlot = state?.learning && Number.isInteger(state.learning_slot) && state.learning_slot >= 0 ? state.learning_slot : null;
    const current = liveSlot !== null ? fromSlot(liveSlot) : awaiting?.target || missing[0];
    el('learn-target').textContent = current ? label(current) : complete ? '收錄範圍已學齊' : '請先確認型號及收錄範圍';
    el('learn-instruction').textContent = active && current ?
      current.power ? '每次準備好指定設定後對準接收頭短按。請使用能從關機直接開到這個設定的訊號。' :
      '對準接收頭送出關機指令。準備第二次時先遮住接收頭，把遙控器調回開機，再對準送出關機。' :
      instruction || (complete ? '請在下一步實測冷氣。' : '準備好遙控器後開始；頁面會跳過已保存的設定。');
    el('learn-live-status').textContent = state?.learning ?
      (state.sample_received ? '2／2　請再發送一次相同設定。' : '1／2　請發送指定設定。') + (lastStatus ? ' ' + lastStatus : '') :
      awaiting ? '等待模塊開始接收…' : lastStatus;
    el('learn-guide-start').disabled = !manageable || !identified || !missing.length;
    el('learn-guide-start').textContent = learned && missing.length ? '繼續收錄缺少的設定' : '開始逐組學碼';
    el('learn-cancel').disabled = !online || busy || !active;
    el('learn-summary').textContent = state ? `本機共保存 ${state.count} 組。重新開啟頁面後，可從缺少的設定繼續。` : '讀取模塊的學碼進度…';
    const testSlots = planned.filter(c => has(state, slotOf(c))).map(slotOf);
    const testKey = testSlots.join(',');
    if (testSignature !== testKey) {
      const prior = el('learn-test-setting').value;
      el('learn-test-setting').replaceChildren(...testSlots.map(n => new Option(label(fromSlot(n)), String(n))));
      if (prior && testSlots.includes(+prior)) el('learn-test-setting').value = prior;
      testSignature = testKey;
    }
    el('learn-test-setting').disabled = !testSlots.length || !manageable || !identified;
    el('learn-test-send').disabled = el('learn-test-setting').disabled || !climatePath || state?.source !== 1;
    el('learn-test-status').textContent = testSlots.length && state?.source !== 1 ? '請先在下方碼庫管理選用「本機學碼庫」，再發送實測。' : '';
    el('learn-tested').disabled = !complete || !identified || locked;
    el('learn-export').disabled = !manageable || !identified || !complete || !el('learn-tested').checked;
    el('learn-export-samples').disabled = !manageable || !identified || !learned;
    const profiles = [{source:0, name:'原有規則碼庫'}, {source:1, name:'本機學碼庫'}, ...(state?.profiles || [])];
    const signature = JSON.stringify(profiles);
    if (sourceSignature !== signature) {
      sourceSignature = signature;
      el('code-source').replaceChildren(...profiles.map(p => new Option(p.name, String(p.source))));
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
        row.className = 'detail-line'; title.textContent = label(fromSlot(n)); button.textContent = '移除'; button.disabled = !manageable;
        button.onclick = () => { if (confirm(`移除「${title.textContent}」的本機樣本？`)) action('delete', {slot:n}); };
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
      actionError.textContent = `${actionLabels[endpoint]}：${detail}`;
      section.append(actionError); actionError.hidden = false; return false;
    } finally { busy = false; render(); }
  }
  async function begin(target, guide) {
    if (!bound() || !ready()) return false;
    if (has(state, slotOf(target)) && !confirm(`重新學習「${label(target)}」？保存成功後會取代原樣本。`)) return false;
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
        el('learn-export-status').textContent = `讀取第 ${i+1}／${settings.length} 組…`;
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
      el('learn-export-status').textContent = forProduction ?
        `已匯出 ${codes.length} 組。請交回 ${link.download}，以便編製內建此型號的量產 BIN。` :
        `已匯出 ${codes.length}／${declared.length} 組待分析樣本。請交回 ${link.download}，並告知缺少或操作異常的設定。`;
    } catch (error) { el('learn-export-status').textContent = error.message || '匯出失敗，請重試。'; }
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
  render(); refresh();
}
if (/^\/learn\/?$/.test(location.pathname)) initLearningPage();
