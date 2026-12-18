// Bulk IBAN checksum validator.
//
// One pass over the raw input bytes.  The four head characters are held
// aside as a six digit number (two letters expand to two digits each,
// then the two check digits) while the body is folded into a running
// accumulator; the head is appended arithmetically at the end of the
// line, which is exactly the rearrangement the checksum prescribes.
//
// The accumulator is only reduced modulo 97 once it reaches 1e11, so a
// dozen expanded digits ride between two divisions while the widest
// fold (four digits at once) still stays far below 2^53 and exact.  Runs of four
// digits and pairs of letters fold in a single multiply, which keeps
// the dependent multiply chain short on the common layouts.  A line
// that is already known to be junk is abandoned with a native search
// for its line feed instead of a byte by byte walk.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

// Letter value table: A-Z and a-z map to 10..35, everything else to -1.
const letterValue = new Int8Array(256).fill(-1);
for (let c = 0; c < 26; c++) {
  letterValue[65 + c] = 10 + c;
  letterValue[97 + c] = 10 + c;
}

function run(inputPath, outputPath) {
  const buf = readFileSync(inputPath);
  const n = buf.length;
  // Eleven bytes is the longest answer line; a line of input is at
  // least its line feed, so this bound always holds.
  const out = Buffer.allocUnsafe(n * 11 + 11);
  let i = 0;
  let o = 0;

  while (i < n) {
    // First non-space byte of the line.
    let b = buf[i];
    while (b === 32) {
      i++;
      if (i >= n) break;
      b = buf[i];
    }
    if (i >= n) break;
    if (b === 10) {
      // Empty or spaces-only line.
      out[o] = 88; out[o + 1] = 88; out[o + 2] = 32; out[o + 3] = 73;
      out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65; out[o + 7] = 76;
      out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
      o += 11;
      i++;
      continue;
    }
    const first = letterValue[b];
    if (first < 0) {
      out[o] = 88; out[o + 1] = 88; out[o + 2] = 32; out[o + 3] = 73;
      out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65; out[o + 7] = 76;
      out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
      o += 11;
      const eol = buf.indexOf(10, i);
      i = eol < 0 ? n : eol + 1;
      continue;
    }
    i++;
    // Second non-space byte must also be a letter for a country code.
    while (i < n && buf[i] === 32) i++;
    const second = i < n ? letterValue[buf[i]] : -1;
    if (second < 0) {
      out[o] = 88; out[o + 1] = 88; out[o + 2] = 32; out[o + 3] = 73;
      out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65; out[o + 7] = 76;
      out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
      o += 11;
      const eol = buf.indexOf(10, i);
      i = eol < 0 ? n : eol + 1;
      continue;
    }
    i++;
    const cc1 = first + 55;
    const cc2 = second + 55;

    // Two check digits, spaces allowed between them.
    while (i < n && buf[i] === 32) i++;
    let d1 = i < n ? buf[i] - 48 : -1;
    if (d1 < 0 || d1 > 9) {
      out[o] = cc1; out[o + 1] = cc2; out[o + 2] = 32; out[o + 3] = 73;
      out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65; out[o + 7] = 76;
      out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
      o += 11;
      const eol = buf.indexOf(10, i);
      i = eol < 0 ? n : eol + 1;
      continue;
    }
    i++;
    while (i < n && buf[i] === 32) i++;
    let d2 = i < n ? buf[i] - 48 : -1;
    if (d2 < 0 || d2 > 9) {
      out[o] = cc1; out[o + 1] = cc2; out[o + 2] = 32; out[o + 3] = 73;
      out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65; out[o + 7] = 76;
      out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
      o += 11;
      const eol = buf.indexOf(10, i);
      i = eol < 0 ? n : eol + 1;
      continue;
    }
    i++;
    const head = (first * 100 + second) * 100 + d1 * 10 + d2;

    // Body: 11..30 alphanumeric characters make the total 15..34.
    let acc = 0;
    let count = 0;
    let ok = true;
    for (;;) {
      if (i >= n) break;
      b = buf[i];
      if (b === 10) {
        i++;
        break;
      }
      if (b === 32) {
        i++;
        continue;
      }
      if (count >= 30) {
        ok = false;
        const eol = buf.indexOf(10, i);
        i = eol < 0 ? n : eol + 1;
        break;
      }
      if (b >= 48 && b <= 57) {
        // Try to fold four digits at once; the lookahead bytes can
        // only all be digits when they belong to this same line.
        if (count <= 26) {
          const b1 = buf[i + 1];
          const b2 = buf[i + 2];
          const b3 = buf[i + 3];
          if (
            b1 >= 48 && b1 <= 57 &&
            b2 >= 48 && b2 <= 57 &&
            b3 >= 48 && b3 <= 57
          ) {
            acc = acc * 10000 +
              b * 1000 + b1 * 100 + b2 * 10 + b3 - 53328;
            count += 4;
            i += 4;
            if (acc >= 1e11) acc %= 97;
            continue;
          }
        }
        acc = acc * 10 + (b - 48);
        count++;
        i++;
      } else {
        const v = letterValue[b];
        if (v < 0) {
          ok = false;
          const eol = buf.indexOf(10, i);
          i = eol < 0 ? n : eol + 1;
          break;
        }
        // A following letter folds together with this one.
        if (count <= 28) {
          const w = letterValue[buf[i + 1]];
          if (w >= 0) {
            acc = acc * 10000 + v * 100 + w;
            count += 2;
            i += 2;
            if (acc >= 1e11) acc %= 97;
            continue;
          }
        }
        acc = acc * 100 + v;
        count++;
        i++;
      }
      if (acc >= 1e11) acc %= 97;
    }

    const valid = ok && count >= 11 &&
      ((acc % 97) * 1000000 + head) % 97 === 1;
    out[o] = cc1;
    out[o + 1] = cc2;
    out[o + 2] = 32;
    if (valid) {
      out[o + 3] = 86; out[o + 4] = 65; out[o + 5] = 76; out[o + 6] = 73;
      out[o + 7] = 68; out[o + 8] = 10;
      o += 9;
    } else {
      out[o + 3] = 73; out[o + 4] = 78; out[o + 5] = 86; out[o + 6] = 65;
      out[o + 7] = 76; out[o + 8] = 73; out[o + 9] = 68; out[o + 10] = 10;
      o += 11;
    }
  }

  writeFileSync(outputPath, out.subarray(0, o));
}

const argIn = process.argv[2];
const argOut = process.argv[3];
if (argIn && argOut) {
  run(argIn, argOut);
} else {
  const name = readdirSync('/input').find((entry) => entry.endsWith('.in'));
  run('/input/' + name, '/output/' + name.slice(0, -3) + '.out');
}
