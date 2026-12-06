# Rubik's Cube Solver

A two-phase (Kociemba-style) solver for the 3x3x3 cube, written from scratch
in TypeScript (Node 22, no dependencies). It reads a set of scrambled cubes
and writes a short move string for each one, in the half-turn metric.

## How it works

The cube is kept as cubies: corner permutation + orientation and edge
permutation + orientation. From that state the solver derives the Kociemba
coordinates (corner twist, edge flip, E-slice position, corner/edge
permutation) and precomputes move tables for all 18 face turns.

Search is two-phase:

- **Phase 1** reaches the subgroup `<U,D,R2,L2,F2,B2>` (every corner and edge
  oriented, the four E-slice edges back in the E-slice). Pruning uses
  breadth-first distance tables over combined coordinates
  (twist+flip, slice+twist, slice+flip).
- **Phase 2** solves inside the subgroup, over the ten subgroup moves,
  pruned by breadth-first tables over (corner perm, slice perm) and
  (edge perm, slice perm).

Phase-1 depth is explored up to 13 (the house baseline stops at 11), and
phase-1 states are enumerated along two paths — plain and prefix-diverse
over the first two moves — so many distinct G1 states are tried per cube
instead of only the first solution found. Everything is bounded by fixed
node counts, never by the clock, so two runs produce identical output.

## Practice result (kit practice set, 10 cubes)

- **Score 648,428** — beats the house two-phase baseline (585,405) by
  63,023 (+10.8%). Average solution length 20.1 moves (baseline 20–22).
- `grade-local --driver process`: answered 10/10, executions 4.8 s / 4.7 s
  of the 60 s wall budget, L1 regrade reproduced byte for byte.

## Run it

```sh
node main.ts
```

Reads the cube set and writes one move string per cube.
