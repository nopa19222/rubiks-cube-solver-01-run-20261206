// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206.
// Written from scratch for this competition: Herbert Kociemba's two-phase
// algorithm, with combined pruning tables (twist+flip, slice+twist, slice+flip
// for phase 1; corner+slice and edge+slice for phase 2) and iterative
// deepening A* (IDA*) search. The cube model (faces U,R,F,D,L,B, the six
// face turns as cubie permutations) follows the competition kit's published
// subject definition; everything else here is my own implementation.
// Deterministic: every budget is counted in search nodes, never in wall
// time, so two runs write identical bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Cube model (spec: faces in Kociemba order U, R, F, D, L, B)
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';

// Corner facelet indices (positions URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB),
// each listing the facelet holding the U/D colour first, then the other two
// clockwise. Edge facelets likewise (UR, UF, UL, UB, DR, DF, DL, DB, FR, FL,
// BL, BR), first facelet holding the U/D/F/B colour.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter-turn face moves as cubie permutations and orientation
// deltas (the kit's published subject definition). cp[i] is the corner that
// moves into position i; co[i] the orientation added there, and likewise ep/eo.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose two moves (apply a first, then b): (a*b).cp[to] = a.cp[b.cp[to]].
function composeMove(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = a.cp[b.cp[to]]; co[to] = (a.co[b.cp[to]] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = a.ep[b.ep[to]]; eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves: move m = face * 3 + power (0 quarter, 1 half, 2 counter).
export const MOVES = [];
export const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) {
  let m = BASIC[f];
  MOVES.push(m);
  m = composeMove(m, BASIC[f]); MOVES.push(m);
  m = composeMove(m, BASIC[f]); MOVES.push(m);
  for (let p = 0; p < 3; p++) MOVE_NAMES.push(FACES[f] + ['', '2', "'"][p]);
}

// Phase 2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2 (indices into MOVES).
export const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------------------------------------------------------------------------
// Small combinatorics helpers
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) BINOM[n][k] = (k === 0 || k === n) ? 1 : (k > n ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]);
}
const C = (n, k) => (k < 0 || k > n ? 0 : BINOM[n][k]);

export function permToIndex(p) {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
export function indexToPerm(idx, n) {
  const p = new Array(n);
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let c = (idx / f) | 0;
    idx -= c * f;
    let v = 0;
    for (;; v++) {
      if (!used[v]) { if (c === 0) break; c--; }
    }
    p[i] = v; used[v] = true;
  }
  return p;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------
// twist: corner orientation as a base-3 number over the first 7 corners.
export function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// flip: edge orientation as a base-2 number over the first 11 edges.
export function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f = (f / 2) | 0; }
  eo[11] = (2 - (sum % 2)) % 2;
  return eo;
}
// slice: which 4 of the 12 edge positions hold E-slice edges (FR, FL, BL, BR),
// ranked colexicographically; the solved cube is 494.
export function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return C(pos[0], 1) + C(pos[1], 2) + C(pos[2], 3) + C(pos[3], 4);
}
const SLICE_SOLVED = 494;
function sliceMask(s) {
  let rem = s;
  let mask = 0;
  for (let j = 3; j >= 0; j--) {
    let p = j;
    while (p + 1 <= 11 && C(p + 1, j + 1) <= rem) p++;
    mask |= (1 << p);
    rem -= C(p, j + 1);
  }
  return mask;
}
function sliceOfMask(mask) {
  const pos = [];
  for (let i = 0; i < 12; i++) if ((mask >> i) & 1) pos.push(i);
  return C(pos[0], 1) + C(pos[1], 2) + C(pos[2], 3) + C(pos[3], 4);
}

// ---------------------------------------------------------------------------
// Coordinate move tables (built once at startup from the move tables above)
// ---------------------------------------------------------------------------
const TWIST_N = 2187, FLIP_N = 2048, SLICE_N = 495, CP_N = 40320, EP_N = 40320, SP_N = 24;
export const twistMove = new Uint16Array(TWIST_N * 18);
export const flipMove = new Uint16Array(FLIP_N * 18);
export const sliceMove = new Uint16Array(SLICE_N * 18);
export const cornerMove = new Uint16Array(CP_N * 10);
export const edgeMove = new Uint16Array(EP_N * 10);
export const slicePermMove = new Uint8Array(SP_N * 10);

export function buildMoveTables() {
  for (let t = 0; t < TWIST_N; t++) {
    const co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = (co[M.cp[to]] + M.co[to]) % 3;
      twistMove[t * 18 + m] = twistOf(nc);
    }
  }
  for (let fl = 0; fl < FLIP_N; fl++) {
    const eo = flipToEo(fl);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = (eo[M.ep[to]] + M.eo[to]) % 2;
      flipMove[fl * 18 + m] = flipOf(ne);
    }
  }
  for (let s = 0; s < SLICE_N; s++) {
    const mask = sliceMask(s);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      let nm = 0;
      for (let to = 0; to < 12; to++) if ((mask >> M.ep[to]) & 1) nm |= (1 << to);
      sliceMove[s * 18 + m] = sliceOfMask(nm);
    }
  }
  for (let c = 0; c < CP_N; c++) {
    const cp = indexToPerm(c, 8);
    for (let j = 0; j < 10; j++) {
      const M = MOVES[P2MOVES[j]];
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = cp[M.cp[to]];
      cornerMove[c * 10 + j] = permToIndex(nc);
    }
  }
  for (let e = 0; e < EP_N; e++) {
    const ep = indexToPerm(e, 8);
    for (let j = 0; j < 10; j++) {
      const M = MOVES[P2MOVES[j]];
      const ne = new Array(8);
      for (let to = 0; to < 8; to++) ne[to] = ep[M.ep[to]];
      edgeMove[e * 10 + j] = permToIndex(ne);
    }
  }
  for (let s = 0; s < SP_N; s++) {
    const sp = indexToPerm(s, 4);
    for (let j = 0; j < 10; j++) {
      const M = MOVES[P2MOVES[j]];
      const ne = new Array(4);
      for (let to = 0; to < 4; to++) ne[to] = sp[M.ep[to + 8] - 8];
      slicePermMove[s * 10 + j] = permToIndex(ne);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables (breadth-first search from the solved coordinates)
// ---------------------------------------------------------------------------
function bfsPrune(size, start, nextIdx) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const d = table[idx] + 1;
    for (let m = 0; m < 18; m++) {
      const n = nextIdx(idx, m);
      if (table[n] === 255) { table[n] = d; queue[tail++] = n; }
    }
  }
  return table;
}
function bfsPrune10(size, start, nextIdx) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const d = table[idx] + 1;
    for (let j = 0; j < 10; j++) {
      const n = nextIdx(idx, j);
      if (table[n] === 255) { table[n] = d; queue[tail++] = n; }
    }
  }
  return table;
}

export let prunTF, prunST, prunSF, prunCS, prunES;
export function buildPruningTables() {
  prunTF = bfsPrune(TWIST_N * FLIP_N, 0, (idx, m) => {
    const t = idx >>> 11, fl = idx & 2047;
    return twistMove[t * 18 + m] * 2048 + flipMove[fl * 18 + m];
  });
  prunST = bfsPrune(SLICE_N * TWIST_N, SLICE_SOLVED * TWIST_N, (idx, m) => {
    const s = (idx / TWIST_N) | 0, t = idx % TWIST_N;
    return sliceMove[s * 18 + m] * TWIST_N + twistMove[t * 18 + m];
  });
  prunSF = bfsPrune(SLICE_N * FLIP_N, SLICE_SOLVED * FLIP_N, (idx, m) => {
    const s = (idx / FLIP_N) | 0, fl = idx % FLIP_N;
    return sliceMove[s * 18 + m] * FLIP_N + flipMove[fl * 18 + m];
  });
  prunCS = bfsPrune10(CP_N * SP_N, 0, (idx, j) => {
    const c = (idx / SP_N) | 0, s = idx % SP_N;
    return cornerMove[c * 10 + j] * SP_N + slicePermMove[s * 10 + j];
  });
  prunES = bfsPrune10(EP_N * SP_N, 0, (idx, j) => {
    const e = (idx / SP_N) | 0, s = idx % SP_N;
    return edgeMove[e * 10 + j] * SP_N + slicePermMove[s * 10 + j];
  });
}

export const heur1 = (t, fl, s) => Math.max(
  prunTF[t * 2048 + fl],
  prunST[s * TWIST_N + t],
  prunSF[s * FLIP_N + fl],
);
export const heur2 = (c, e, s) => Math.max(prunCS[c * SP_N + s], prunES[e * SP_N + s]);

// ---------------------------------------------------------------------------
// Search. Budgets are counted in nodes (deterministic), never in wall time.
// ---------------------------------------------------------------------------
let nodeCount = 0;
let nodeLimit = 0;
const nodesLeft = () => nodeLimit - nodeCount;

// Opposite face of face pf (order U,R,F,D,L,B): U<->D, R<->L, F<->B.
const OPP = [3, 4, 5, 0, 1, 2];

// Phase 1: enumerate move sequences of exactly maxDepth reaching G1
// (twist 0, flip 0, slice solved). Collects up to cap solutions.
function enumPhase1(t, fl, s, depth, maxDepth, prevFace, stack, out, cap) {
  nodeCount++;
  if (nodeCount >= nodeLimit || out.length >= cap) return;
  if (depth === maxDepth) {
    if (t === 0 && fl === 0 && s === SLICE_SOLVED) out.push(stack.slice());
    return;
  }
  const rem = maxDepth - depth;
  if (heur1(t, fl, s) > rem) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    const nt = twistMove[t * 18 + m];
    const nf = flipMove[fl * 18 + m];
    const ns = sliceMove[s * 18 + m];
    if (heur1(nt, nf, ns) > rem - 1) continue;
    stack.push(m);
    enumPhase1(nt, nf, ns, depth + 1, maxDepth, face, stack, out, cap);
    stack.pop();
    if (nodeCount >= nodeLimit || out.length >= cap) return;
  }
}

// Phase 2: IDA* from a G1 cube (coords cp, ep, sp) to the solved cube,
// using only the 10 phase-2 moves. Returns the move list or null.
function searchPhase2(cp, ep, sp, maxDepth) {
  for (let d = heur2(cp, ep, sp); d <= maxDepth; d++) {
    const r = dfsPhase2(cp, ep, sp, 0, d, -1, []);
    if (r !== null) return r;
    if (nodeCount >= nodeLimit) return null;
  }
  return null;
}
function dfsPhase2(cp, ep, sp, depth, maxDepth, prevFace, stack) {
  nodeCount++;
  if (nodeCount >= nodeLimit) return null;
  if (depth === maxDepth) {
    return (cp === 0 && ep === 0 && sp === 0) ? stack.slice() : null;
  }
  const rem = maxDepth - depth;
  if (heur2(cp, ep, sp) > rem) return null;
  for (let j = 0; j < 10; j++) {
    const m = P2MOVES[j];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    const nc = cornerMove[cp * 10 + j];
    const ne = edgeMove[ep * 10 + j];
    const ns = slicePermMove[sp * 10 + j];
    if (heur2(nc, ne, ns) > rem - 1) continue;
    stack.push(m);
    const r = dfsPhase2(nc, ne, ns, depth + 1, maxDepth, face, stack);
    stack.pop();
    if (r !== null) return r;
    if (nodeCount >= nodeLimit) return null;
  }
  return null;
}

// Apply a move list to cubie arrays, returning a fresh cube object.
export function applyMoves(cube, moves) {
  const cp = cube.cp.slice(), co = cube.co.slice(), ep = cube.ep.slice(), eo = cube.eo.slice();
  for (const m of moves) {
    const M = MOVES[m];
    const ocp = cp.slice(), oco = co.slice(), oep = ep.slice(), oeo = eo.slice();
    for (let to = 0; to < 8; to++) { cp[to] = ocp[M.cp[to]]; co[to] = (oco[M.cp[to]] + M.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { ep[to] = oep[M.ep[to]]; eo[to] = (oeo[M.ep[to]] + M.eo[to]) % 2; }
  }
  return { cp, co, ep, eo };
}
export const isSolvedCube = (c) => {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
};

// Phase-1 solutions are collected two ways: the plain depth-first order
// (first P1_CAP) and a prefix-diverse pass (P1_PREFIX_CAP solutions per
// two-move prefix), so the tried G1 states are not all near-neighbours.
function collectPhase1(t0, f0, s0, d1) {
  const sols = [];
  const seen = new Set();
  const addAll = (arr) => {
    for (const s of arr) {
      const k = s.join(',');
      if (!seen.has(k)) { seen.add(k); sols.push(s); }
    }
  };
  const plain = [];
  enumPhase1(t0, f0, s0, 0, d1, -1, [], plain, P1_CAP);
  addAll(plain);
  for (let m0 = 0; m0 < 18 && nodeCount < nodeLimit; m0++) {
    const f0a = (m0 / 3) | 0;
    const t1 = twistMove[t0 * 18 + m0], f1 = flipMove[f0 * 18 + m0], s1 = sliceMove[s0 * 18 + m0];
    if (heur1(t1, f1, s1) > d1 - 1) continue;
    for (let m1 = 0; m1 < 18 && nodeCount < nodeLimit; m1++) {
      const f1a = (m1 / 3) | 0;
      if (f1a === f0a) continue;
      if (f1a === OPP[f0a] && f1a < f0a) continue;
      const t2 = twistMove[t1 * 18 + m1], f2 = flipMove[f1 * 18 + m1], s2 = sliceMove[s1 * 18 + m1];
      if (heur1(t2, f2, s2) > d1 - 2) continue;
      const sub = [];
      enumPhase1(t2, f2, s2, 2, d1, f1a, [m0, m1], sub, P1_PREFIX_CAP);
      addAll(sub);
    }
  }
  return sols;
}

// Solve one cube. Tries phase-1 depths from the heuristic upward, runs
// phase 2 on each phase-1 solution found, and keeps the shortest total.
export function solveCube(cube) {
  const t0 = twistOf(cube.co), f0 = flipOf(cube.eo), s0 = sliceOf(cube.ep);
  let best = null;
  let bestLen = 99;
  const h1 = heur1(t0, f0, s0);
  for (let d1 = h1; d1 <= 13; d1++) {
    if (nodeCount >= nodeLimit) break;
    const sols = collectPhase1(t0, f0, s0, d1);
    const tried = new Set();
    for (const s1 of sols) {
      if (nodeCount >= nodeLimit) break;
      const c1 = applyMoves(cube, s1);
      const maxD2 = bestLen === 99 ? 14 : bestLen - d1 - 1;
      if (maxD2 < 0) continue;
      const cp = permToIndex(c1.cp);
      const ep = permToIndex(c1.ep.slice(0, 8));
      const sp = permToIndex(c1.ep.slice(8, 12).map((v) => v - 8));
      const key = cp * 40320 * 24 + ep * 24 + sp;
      if (tried.has(key)) continue;
      tried.add(key);
      if (heur2(cp, ep, sp) > maxD2) continue;
      const savedLimit = nodeLimit;
      nodeLimit = Math.min(nodeLimit, nodeCount + P2_CALL_NODES);
      const s2 = searchPhase2(cp, ep, sp, maxD2);
      nodeLimit = savedLimit;
      if (s2 !== null) {
        const tot = d1 + s2.length;
        if (tot < bestLen) { bestLen = tot; best = s1.concat(s2); }
      }
      if (bestLen <= 16) return best;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Parsing a facelet string into cubie form
// ---------------------------------------------------------------------------
export function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cube = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cube.cp[i] = j;
    cube.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    cube.ep[i] = j;
    cube.eo[i] = o;
  }
  return cube;
}

// ---------------------------------------------------------------------------
// Main: one run over the whole set; node budget per cube, fixed.
// ---------------------------------------------------------------------------
export const PER_CUBE_NODES = 6000000;
export const P1_CAP = 150;
export const P1_PREFIX_CAP = 4;
export const P2_CALL_NODES = 100000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
buildMoveTables();
buildPruningTables();

for (const id of readdirSync(I).sort()) {
  const cube = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  nodeCount = 0;
  nodeLimit = PER_CUBE_NODES;
  let moves = solveCube(cube);
  if (moves === null) throw new Error(`${id}: no solution found`);
  const check = applyMoves(cube, moves);
  if (!isSolvedCube(check)) throw new Error(`${id}: solution does not solve the cube`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
}
