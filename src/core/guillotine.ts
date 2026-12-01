import { Frac, ZERO, f } from './fraction';

/**
 * Guillotine (through-cut) planning over exact rationals.
 *
 * A cut is a single straight horizontal or vertical line that runs through
 * the WHOLE current sub-board, splitting it into two. A cut may follow part
 * edges but must never cross a part interior. Recursion ends when every part
 * is a standalone sub-board exactly matching its outer rectangle; leftover
 * material becomes scrap leaves that may be discarded whole.
 *
 * All coordinates/dimensions are Frac values — no floating point is used for
 * any feasibility or optimality decision.
 */

export type CutDir = 'H' | 'V';

export interface Rect {
  x: Frac;
  y: Frac;
  w: Frac;
  h: Frac;
}

export interface PartSpec {
  id: string;
  x: Frac;
  y: Frac;
  w: Frac;
  h: Frac;
}

export interface CutLayout {
  board: Rect;
  parts: PartSpec[];
}

export interface CutLine {
  dir: CutDir;
  /** Coordinate of the line: y for a horizontal cut, x for a vertical cut. */
  at: Frac;
}

export type LeafKind = 'part' | 'scrap';

export interface CutTreeNode {
  nodeId: string;
  board: Rect;
  partIds: string[];
  /** null at a leaf. */
  cut: CutLine | null;
  /** [low side, high side]: [left, right] for V, [below, above] for H. */
  children: CutTreeNode[];
  leafKind: LeafKind | null;
  /** Set when leafKind === 'part'. */
  partId: string | null;
  /** Length of the cut at this node (board width for H, height for V); 0 at leaves. */
  length: Frac;
}

export interface CutOperation {
  seq: number;
  /** Tree node this cut belongs to, for walk-through tracking. */
  nodeId: string;
  dir: CutDir;
  at: Frac;
  /** The sub-board this cut runs through. */
  board: Rect;
  length: Frac;
  lowBoard: Rect;
  highBoard: Rect;
  lowParts: string[];
  highParts: string[];
}

export interface TriedLine extends CutLine {
  legal: boolean;
  /** Part ids whose interior the line would cross. */
  blockedBy: string[];
}

export interface ImpossibleEvidence {
  board: Rect;
  partIds: string[];
  /** Every internal boundary coordinate considered, with the blocking parts. */
  triedLines: TriedLine[];
  message: string;
}

export type PlanStatus = 'invalid' | 'optimal' | 'exhausted' | 'impossible';

export interface PlanResult {
  status: PlanStatus;
  tree: CutTreeNode | null;
  operations: CutOperation[];
  totalLength: Frac;
  cutCount: number;
  /** Distinct memoized subproblems evaluated. */
  subproblems: number;
  /** Evaluations allowed before the search stopped. Infinity means unlimited. */
  budget: number;
  /** True when every legal first cut and all successors were enumerated. */
  fullyEnumerated: boolean;
  evidence: ImpossibleEvidence | null;
  validationErrors: string[];
  /** Fingerprint of the layout the plan was computed for. */
  fingerprint: string;
}

export interface LayoutIssue {
  code: 'no-parts' | 'bad-part' | 'duplicate-part' | 'out-of-board' | 'overlap' | 'bad-board';
  message: string;
  partId?: string;
  otherId?: string;
}

// ---------------------------------------------------------------------------
// Rect helpers
// ---------------------------------------------------------------------------

export function rectX2(r: Rect): Frac {
  return r.x.add(r.w);
}

export function rectY2(r: Rect): Frac {
  return r.y.add(r.h);
}

export function rectEqual(a: Rect, b: Rect): boolean {
  return a.x.eq(b.x) && a.y.eq(b.y) && a.w.eq(b.w) && a.h.eq(b.h);
}

export function rectKey(r: Rect): string {
  return `${r.x.toCanonical()}|${r.y.toCanonical()}|${r.w.toCanonical()}|${r.h.toCanonical()}`;
}

function strictPositive(v: Frac): boolean {
  return v.cmp(ZERO) > 0;
}

/** Interior intersection: touching edges/corners do NOT count as overlap. */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x.cmp(rectX2(b)) < 0 &&
    b.x.cmp(rectX2(a)) < 0 &&
    a.y.cmp(rectY2(b)) < 0 &&
    b.y.cmp(rectY2(a)) < 0
  );
}

export function rectContainsRect(outer: Rect, inner: Rect): boolean {
  return (
    inner.x.cmp(outer.x) >= 0 &&
    inner.y.cmp(outer.y) >= 0 &&
    rectX2(inner).cmp(rectX2(outer)) <= 0 &&
    rectY2(inner).cmp(rectY2(outer)) <= 0
  );
}

// ---------------------------------------------------------------------------
// Layout validation
// ---------------------------------------------------------------------------

export function validateLayout(layout: CutLayout): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  const board = layout.board;
  if (!board || !strictPositive(board.w) || !strictPositive(board.h)) {
    issues.push({ code: 'bad-board', message: '母板净矩形的宽、高必须为正有理数' });
    return issues;
  }
  if (!Array.isArray(layout.parts) || layout.parts.length === 0) {
    issues.push({ code: 'no-parts', message: '缺件：至少需要一个已确认零件才能规划裁切' });
    return issues;
  }
  const seen = new Set<string>();
  for (const p of layout.parts) {
    if (!p || !p.id) {
      issues.push({ code: 'bad-part', message: '存在没有唯一身份的零件' });
      continue;
    }
    if (seen.has(p.id)) {
      issues.push({ code: 'duplicate-part', message: `重复件：零件编号 ${p.id} 出现了不止一次`, partId: p.id });
      continue;
    }
    seen.add(p.id);
    if (!strictPositive(p.w) || !strictPositive(p.h)) {
      issues.push({ code: 'bad-part', message: `零件 ${p.id} 的宽、高必须为正有理数`, partId: p.id });
      continue;
    }
    if (!rectContainsRect(board, p)) {
      issues.push({
        code: 'out-of-board',
        message: `零件 ${p.id} 越出母板净矩形（含负坐标或超出板边）`,
        partId: p.id,
      });
    }
  }
  for (let i = 0; i < layout.parts.length; i += 1) {
    for (let j = i + 1; j < layout.parts.length; j += 1) {
      const a = layout.parts[i];
      const b = layout.parts[j];
      if (!a?.id || !b?.id) continue;
      if (rectsOverlap(a, b)) {
        issues.push({
          code: 'overlap',
          message: `零件 ${a.id} 与 ${b.id} 的内部相交（边贴合允许，内部重叠不允许）`,
          partId: a.id,
          otherId: b.id,
        });
      }
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Fingerprint (plan invalidation)
// ---------------------------------------------------------------------------

export function layoutFingerprint(layout: CutLayout): string {
  const b = layout.board;
  const parts = layout.parts
    .map((p) => `${p.id}@${p.x.toCanonical()},${p.y.toCanonical()},${p.w.toCanonical()},${p.h.toCanonical()}`)
    .sort()
    .join(';');
  return `B[${b.x.toCanonical()},${b.y.toCanonical()},${b.w.toCanonical()},${b.h.toCanonical()}]#${parts}`;
}

// ---------------------------------------------------------------------------
// Candidate cut enumeration
// ---------------------------------------------------------------------------

/** A vertical line at `at` crosses part p's interior when p.x < at < p.x+p.w. */
function vLineStraddles(p: PartSpec, at: Frac): boolean {
  return p.x.cmp(at) < 0 && at.cmp(rectX2(p)) < 0;
}

/** A horizontal line at `at` crosses part p's interior when p.y < at < p.y+p.h. */
function hLineStraddles(p: PartSpec, at: Frac): boolean {
  return p.y.cmp(at) < 0 && at.cmp(rectY2(p)) < 0;
}

interface Candidate extends CutLine {
  blockedBy: string[];
  legal: boolean;
}

/**
 * Candidate lines are strictly-internal part boundary coordinates only:
 * the sub-board's own edges are excluded (they are not cuts), and no other
 * coordinates are ever proposed (no arbitrary local short cuts).
 *
 * Ordering required by the spec for deterministic tie-breaks:
 * horizontal before vertical, coordinates ascending within each direction.
 */
export function enumerateCandidates(rect: Rect, parts: PartSpec[]): Candidate[] {
  const hCoords = new Map<string, Frac>();
  const vCoords = new Map<string, Frac>();
  const loY = rect.y;
  const hiY = rectY2(rect);
  const loX = rect.x;
  const hiX = rectX2(rect);
  for (const p of parts) {
    for (const v of [p.y, rectY2(p)]) {
      if (v.cmp(loY) > 0 && v.cmp(hiY) < 0) hCoords.set(v.toCanonical(), v);
    }
    for (const v of [p.x, rectX2(p)]) {
      if (v.cmp(loX) > 0 && v.cmp(hiX) < 0) vCoords.set(v.toCanonical(), v);
    }
  }
  const sortAsc = (a: Frac, b: Frac) => a.cmp(b);
  const out: Candidate[] = [];
  for (const at of [...hCoords.values()].sort(sortAsc)) {
    const blockedBy = parts.filter((p) => hLineStraddles(p, at)).map((p) => p.id);
    out.push({ dir: 'H', at, blockedBy, legal: blockedBy.length === 0 });
  }
  for (const at of [...vCoords.values()].sort(sortAsc)) {
    const blockedBy = parts.filter((p) => vLineStraddles(p, at)).map((p) => p.id);
    out.push({ dir: 'V', at, blockedBy, legal: blockedBy.length === 0 });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Memoized planner
// ---------------------------------------------------------------------------

interface SolveContext {
  byId: Map<string, PartSpec>;
  memo: Map<string, SubOutcome>;
  budget: number;
  evaluations: number;
  stopped: boolean;
}

type SolvedOutcome = { kind: 'solved'; tree: CutTreeNode; length: Frac; cuts: number };
type SubOutcome = SolvedOutcome | { kind: 'impossible'; evidence: ImpossibleEvidence };

/** Exhaustion carries the best fully-solved alternative found so far, if any. */
type ExhaustedOutcome = { kind: 'exhausted'; best: SolvedOutcome | null };

let nodeSeq = 0;
function nextNodeId(): string {
  nodeSeq += 1;
  return `N${nodeSeq}`;
}

function splitParts(parts: PartSpec[], line: CutLine): { low: PartSpec[]; high: PartSpec[] } {
  const low: PartSpec[] = [];
  const high: PartSpec[] = [];
  for (const p of parts) {
    if (line.dir === 'H') {
      if (rectY2(p).cmp(line.at) <= 0) low.push(p);
      else high.push(p);
    } else {
      if (rectX2(p).cmp(line.at) <= 0) low.push(p);
      else high.push(p);
    }
  }
  return { low, high };
}

function childRects(rect: Rect, line: CutLine): [Rect, Rect] {
  if (line.dir === 'H') {
    return [
      { x: rect.x, y: rect.y, w: rect.w, h: line.at.sub(rect.y) },
      { x: rect.x, y: line.at, w: rect.w, h: rectY2(rect).sub(line.at) },
    ];
  }
  return [
    { x: rect.x, y: rect.y, w: line.at.sub(rect.x), h: rect.h },
    { x: line.at, y: rect.y, w: rectX2(rect).sub(line.at), h: rect.h },
  ];
}

function leafNode(rect: Rect, ids: string[], kind: LeafKind, partId: string | null): CutTreeNode {
  return {
    nodeId: nextNodeId(),
    board: rect,
    partIds: ids,
    cut: null,
    children: [],
    leafKind: kind,
    partId,
    length: ZERO,
  };
}

function solve(ctx: SolveContext, rect: Rect, rawIds: string[]): SubOutcome | ExhaustedOutcome {
  if (ctx.stopped) return { kind: 'exhausted', best: null };
  const ids = [...rawIds].sort();
  const key = `${rectKey(rect)}#${ids.join(',')}`;
  const cached = ctx.memo.get(key);
  if (cached) return cached;

  ctx.evaluations += 1;
  if (ctx.evaluations > ctx.budget) {
    ctx.stopped = true;
    return { kind: 'exhausted', best: null };
  }

  const parts = ids.map((id) => ctx.byId.get(id)!).filter(Boolean);
  const sortedIds = [...ids].sort();

  // Empty sub-board: pure scrap, discard whole.
  if (parts.length === 0) {
    const outcome: SubOutcome = { kind: 'solved', tree: leafNode(rect, [], 'scrap', null), length: ZERO, cuts: 0 };
    ctx.memo.set(key, outcome);
    return outcome;
  }

  // One part exactly matching the sub-board: finished product. A single part
  // with leftover margins is NOT treated as finished — cuts must continue.
  if (parts.length === 1) {
    const only = parts[0];
    if (rectEqual(only, rect)) {
      const outcome: SubOutcome = {
        kind: 'solved',
        tree: leafNode(rect, sortedIds, 'part', only.id),
        length: ZERO,
        cuts: 0,
      };
      ctx.memo.set(key, outcome);
      return outcome;
    }
  }

  const candidates = enumerateCandidates(rect, parts);
  const legal = candidates.filter((c) => c.legal);
  if (legal.length === 0) {
    const evidence: ImpossibleEvidence = {
      board: rect,
      partIds: sortedIds,
      triedLines: candidates.map((c) => ({ dir: c.dir, at: c.at, legal: c.legal, blockedBy: c.blockedBy })),
      message:
        candidates.length === 0
          ? `子板 ${rectKey(rect)} 内没有任何零件边界可作为贯穿切线，却仍含 ${parts.length} 件或余边`
          : `子板 ${rectKey(rect)} 的全部 ${candidates.length} 条候选切线都穿过零件内部，无法贯穿分离`,
    };
    const outcome: SubOutcome = { kind: 'impossible', evidence };
    ctx.memo.set(key, outcome);
    return outcome;
  }

  let best: { tree: CutTreeNode; length: Frac; cuts: number } | null = null;
  let firstImpossible: ImpossibleEvidence | null = null;

  for (const cand of legal) {
    const [lowRect, highRect] = childRects(rect, cand);
    const { low, high } = splitParts(parts, cand);
    const lowIds = low.map((p) => p.id).sort();
    const highIds = high.map((p) => p.id).sort();
    const rLow = solve(ctx, lowRect, lowIds);
    const rHigh = solve(ctx, highRect, highIds);
    if (rLow.kind === 'exhausted' || rHigh.kind === 'exhausted') {
      // Budget ran out. Keep any fully solved alternative found earlier;
      // never convert incompleteness into an impossibility claim.
      return { kind: 'exhausted', best: best ? { kind: 'solved' as const, ...best } : null };
    }
    if (rLow.kind === 'impossible') {
      if (!firstImpossible) firstImpossible = rLow.evidence;
      continue;
    }
    if (rHigh.kind === 'impossible') {
      if (!firstImpossible) firstImpossible = rHigh.evidence;
      continue;
    }
    const cutLength = cand.dir === 'H' ? rect.w : rect.h;
    const totalLength = cutLength.add(rLow.length).add(rHigh.length);
    const totalCuts = 1 + rLow.cuts + rHigh.cuts;
    const better =
      best === null ||
      totalLength.cmp(best.length) < 0 ||
      (totalLength.cmp(best.length) === 0 && totalCuts < best.cuts);
    // Candidates are already generated in the required tie-break order
    // (H before V, coordinate ascending, low subtree before high), so equal
    // metrics keep the first encountered tree.
    if (better) {
      const line: CutLine = { dir: cand.dir, at: cand.at };
      best = {
        length: totalLength,
        cuts: totalCuts,
        tree: {
          nodeId: nextNodeId(),
          board: rect,
          partIds: sortedIds,
          cut: line,
          children: [rLow.tree, rHigh.tree],
          leafKind: null,
          partId: null,
          length: cutLength,
        },
      };
    }
  }

  if (!best) {
    // Every legal first cut led to a proven-impossible descendant: bubble the
    // first evidence up as this subproblem's proof.
    const outcome: SubOutcome = {
      kind: 'impossible',
      evidence: firstImpossible ?? {
        board: rect,
        partIds: sortedIds,
        triedLines: candidates.map((c) => ({ dir: c.dir, at: c.at, legal: c.legal, blockedBy: c.blockedBy })),
        message: '所有合法首刀的后继子板均无法贯穿分离',
      },
    };
    ctx.memo.set(key, outcome);
    return outcome;
  }
  const outcome: SubOutcome = { kind: 'solved', tree: best.tree, length: best.length, cuts: best.cuts };
  ctx.memo.set(key, outcome);
  return outcome;
}

// ---------------------------------------------------------------------------
// Operation list (preorder walk = a valid cutting sequence)
// ---------------------------------------------------------------------------

export function treeOperations(tree: CutTreeNode): CutOperation[] {
  const ops: CutOperation[] = [];
  let seq = 0;
  const walk = (node: CutTreeNode) => {
    if (!node.cut) return;
    seq += 1;
    const [lowBoard, highBoard] = childRects(node.board, node.cut);
    ops.push({
      seq,
      nodeId: node.nodeId,
      dir: node.cut.dir,
      at: node.cut.at,
      board: node.board,
      length: node.length,
      lowBoard,
      highBoard,
      lowParts: node.children[0]?.partIds ?? [],
      highParts: node.children[1]?.partIds ?? [],
    });
    walk(node.children[0]);
    walk(node.children[1]);
  };
  walk(tree);
  return ops;
}

export function treeTotals(tree: CutTreeNode): { length: Frac; cuts: number } {
  let length = ZERO;
  let cuts = 0;
  const walk = (node: CutTreeNode) => {
    if (node.cut) {
      length = length.add(node.length);
      cuts += 1;
      walk(node.children[0]);
      walk(node.children[1]);
    }
  };
  walk(tree);
  return { length, cuts };
}

// ---------------------------------------------------------------------------
// Public planning entry point
// ---------------------------------------------------------------------------

export interface PlanOptions {
  /** Max subproblem evaluations. Defaults to unlimited. */
  budget?: number;
}

export function planGuillotine(layout: CutLayout, options: PlanOptions = {}): PlanResult {
  const fingerprint = layoutFingerprint(layout);
  const issues = validateLayout(layout);
  if (issues.length > 0) {
    return {
      status: 'invalid',
      tree: null,
      operations: [],
      totalLength: ZERO,
      cutCount: 0,
      subproblems: 0,
      budget: options.budget ?? Number.POSITIVE_INFINITY,
      fullyEnumerated: false,
      evidence: null,
      validationErrors: issues.map((i) => i.message),
      fingerprint,
    };
  }
  nodeSeq = 0;
  const byId = new Map(layout.parts.map((p) => [p.id, p]));
  const ctx: SolveContext = {
    byId,
    memo: new Map(),
    budget: options.budget ?? Number.POSITIVE_INFINITY,
    evaluations: 0,
    stopped: false,
  };
  const ids = layout.parts.map((p) => p.id);
  const outcome = solve(ctx, layout.board, ids);

  if (outcome.kind === 'impossible') {
    return {
      status: 'impossible',
      tree: null,
      operations: [],
      totalLength: ZERO,
      cutCount: 0,
      subproblems: ctx.evaluations,
      budget: ctx.budget,
      fullyEnumerated: true,
      evidence: outcome.evidence,
      validationErrors: [],
      fingerprint,
    };
  }
  if (outcome.kind === 'exhausted') {
    const best = outcome.best;
    return {
      status: 'exhausted',
      tree: best?.tree ?? null,
      operations: best ? treeOperations(best.tree) : [],
      totalLength: best?.length ?? ZERO,
      cutCount: best?.cuts ?? 0,
      subproblems: ctx.evaluations,
      budget: ctx.budget,
      fullyEnumerated: false,
      evidence: null,
      validationErrors: [],
      fingerprint,
    };
  }
  return {
    status: 'optimal',
    tree: outcome.tree,
    operations: treeOperations(outcome.tree),
    totalLength: outcome.length,
    cutCount: outcome.cuts,
    subproblems: ctx.evaluations,
    budget: ctx.budget,
    fullyEnumerated: true,
    evidence: null,
    validationErrors: [],
    fingerprint,
  };
}

// ---------------------------------------------------------------------------
// Independent checker
//
// It does NOT trust the planner's tree: it re-derives every sub-board from the
// original board and the operation list (a board pool simulation), then checks
// every finished part against its own outer rectangle. Total length is only a
// side output, never the sole criterion.
// ---------------------------------------------------------------------------

export interface VerificationResult {
  ok: boolean;
  errors: string[];
  totalLength: Frac;
  cutCount: number;
  finishedParts: string[];
  scrapBoards: Rect[];
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x.eq(b.x) && a.y.eq(b.y) && a.w.eq(b.w) && a.h.eq(b.h);
}

/** Tree-level structural verification (recursive, from the original board). */
export function verifyTree(layout: CutLayout, tree: CutTreeNode): VerificationResult {
  const errors: string[] = [];
  const byId = new Map(layout.parts.map((p) => [p.id, p]));
  let totalLength = ZERO;
  let cutCount = 0;
  const finishedParts: string[] = [];
  const scrapBoards: Rect[] = [];
  const allIds = new Set(layout.parts.map((p) => p.id));

  const recurse = (node: CutTreeNode, expectedBoard: Rect, allowedIds: Set<string>) => {
    if (!sameRect(node.board, expectedBoard)) {
      errors.push(`节点 ${node.nodeId} 的子板边界与逐刀推导结果不一致`);
    }
    const idSet = new Set(node.partIds);
    if (idSet.size !== node.partIds.length) errors.push(`节点 ${node.nodeId} 的零件列表有重复`);
    for (const id of idSet) {
      if (!allIds.has(id)) errors.push(`节点 ${node.nodeId} 引用了不存在的零件 ${id}`);
      if (!allowedIds.has(id)) errors.push(`节点 ${node.nodeId} 出现了不属于该子板的零件 ${id}`);
    }
    if (!node.cut) {
      if (node.leafKind === 'scrap') {
        if (idSet.size !== 0) errors.push(`余料叶 ${node.nodeId} 不应携带零件`);
        scrapBoards.push(node.board);
        return;
      }
      if (node.leafKind === 'part') {
        if (idSet.size !== 1 || !node.partId) {
          errors.push(`成品叶 ${node.nodeId} 必须恰好对应一件`);
          return;
        }
        const part = byId.get(node.partId);
        if (!part) {
          errors.push(`成品叶 ${node.nodeId} 的零件 ${node.partId} 在原板布局中缺失`);
          return;
        }
        if (!sameRect(part, node.board)) {
          errors.push(`零件 ${part.id} 的成品子板仍带余边，不能冒称成品`);
          return;
        }
        finishedParts.push(part.id);
        return;
      }
      errors.push(`节点 ${node.nodeId} 既无切线也不是合法叶节点`);
      return;
    }
    // Internal node: the cut must be strictly internal.
    const line = node.cut;
    if (line.dir === 'H') {
      if (!(line.at.cmp(node.board.y) > 0 && line.at.cmp(rectY2(node.board)) < 0)) {
        errors.push(`节点 ${node.nodeId} 的水平切线不在子板内部`);
      }
    } else if (!(line.at.cmp(node.board.x) > 0 && line.at.cmp(rectX2(node.board)) < 0)) {
      errors.push(`节点 ${node.nodeId} 的竖直切线不在子板内部`);
    }
    // No contained part's interior may be crossed.
    for (const id of idSet) {
      const p = byId.get(id);
      if (!p) continue;
      const crosses = line.dir === 'H' ? hLineStraddles(p, line.at) : vLineStraddles(p, line.at);
      if (crosses) errors.push(`节点 ${node.nodeId} 的切线穿过零件 ${id} 内部`);
    }
    if (node.children.length !== 2) {
      errors.push(`节点 ${node.nodeId} 必须有两个子板`);
      return;
    }
    const [lowRect, highRect] = childRects(node.board, line);
    const [lowNode, highNode] = node.children;
    if (!sameRect(lowNode.board, lowRect) || !sameRect(highNode.board, highRect)) {
      errors.push(`节点 ${node.nodeId} 的子板未沿切线精确瓜分当前子板`);
    }
    totalLength = totalLength.add(node.length);
    cutCount += 1;
    const expectedLen = line.dir === 'H' ? node.board.w : node.board.h;
    if (!node.length.eq(expectedLen)) errors.push(`节点 ${node.nodeId} 的刀长不等于贯穿长度`);
    // Every part must land on exactly one side.
    const lowSet = new Set(lowNode.partIds);
    const highSet = new Set(highNode.partIds);
    for (const id of idSet) {
      if (lowSet.has(id) === highSet.has(id)) {
        errors.push(`零件 ${id} 在节点 ${node.nodeId} 未被唯一分到一侧`);
      }
    }
    recurse(lowNode, lowRect, lowSet);
    recurse(highNode, highRect, highSet);
  };

  if (!sameRect(tree.board, layout.board)) errors.push('切树根节点子板不是原始母板');
  recurse(tree, layout.board, allIds);
  const finishedSet = new Set(finishedParts);
  for (const p of layout.parts) {
    if (!finishedSet.has(p.id)) errors.push(`零件 ${p.id} 从未成为与其外框相同的独立成品`);
  }
  return { ok: errors.length === 0, errors, totalLength, cutCount, finishedParts, scrapBoards };
}

/**
 * Operation-pool verification: starts from the original board alone and, for
 * each operation in sequence, consumes the named sub-board and replaces it
 * with the two boards the through cut would produce. A cut whose board is not
 * currently in the pool means it runs on a sub-board that has not been
 * separated yet — exactly the "提前切" failure the walk-through forbids.
 */
export function verifyOperations(layout: CutLayout, operations: CutOperation[]): VerificationResult {
  const errors: string[] = [];
  const pool: Rect[] = [layout.board];
  let totalLength = ZERO;
  const findIndex = (r: Rect) => pool.findIndex((q) => sameRect(q, r));
  for (const op of operations) {
    const idx = findIndex(op.board);
    if (idx < 0) {
      errors.push(`第 ${op.seq} 刀作用于尚未分出的子板 ${rectKey(op.board)}`);
      continue;
    }
    if (op.dir === 'H') {
      if (!(op.at.cmp(op.board.y) > 0 && op.at.cmp(rectY2(op.board)) < 0)) {
        errors.push(`第 ${op.seq} 刀不是子板内部的水平贯穿线`);
      }
    } else if (!(op.at.cmp(op.board.x) > 0 && op.at.cmp(rectX2(op.board)) < 0)) {
      errors.push(`第 ${op.seq} 刀不是子板内部的竖直贯穿线`);
    }
    for (const p of layout.parts) {
      if (!rectContainsRect(op.board, p)) continue;
      const crosses = op.dir === 'H' ? hLineStraddles(p, op.at) : vLineStraddles(p, op.at);
      if (crosses) errors.push(`第 ${op.seq} 刀穿过零件 ${p.id} 内部`);
    }
    const [low, high] = childRects(op.board, { dir: op.dir, at: op.at });
    if (!sameRect(op.lowBoard, low) || !sameRect(op.highBoard, high)) {
      errors.push(`第 ${op.seq} 刀生成的子板与贯穿分割不符`);
    }
    const expectedLen = op.dir === 'H' ? op.board.w : op.board.h;
    if (!op.length.eq(expectedLen)) errors.push(`第 ${op.seq} 刀刀长不等于贯穿长度`);
    totalLength = totalLength.add(op.length);
    pool.splice(idx, 1, low, high);
  }
  const finishedParts: string[] = [];
  const scrapBoards: Rect[] = [];
  for (const board of pool) {
    const inside = layout.parts.filter((p) => rectContainsRect(board, p));
    if (inside.length === 0) {
      scrapBoards.push(board);
      continue;
    }
    if (inside.length === 1 && sameRect(inside[0], board)) {
      finishedParts.push(inside[0].id);
      continue;
    }
    errors.push(`终态子板 ${rectKey(board)} 仍含 ${inside.length} 件或余边，不是合法成品/余料`);
  }
  for (const p of layout.parts) {
    if (!finishedParts.includes(p.id)) errors.push(`零件 ${p.id} 未核验为独立成品`);
  }
  return {
    ok: errors.length === 0,
    errors,
    totalLength,
    cutCount: operations.length,
    finishedParts,
    scrapBoards,
  };
}

// ---------------------------------------------------------------------------
// Built-in teaching scenarios
// ---------------------------------------------------------------------------

function part(id: string, x: string, y: string, w: string, h: string): PartSpec {
  return { id, x: f(x), y: f(y), w: f(w), h: f(h) };
}

/** 4×4 board tiled by four 2×2 parts: solvable, total length 8, 3 cuts. */
export function buildFourByFourLayout(): CutLayout {
  return {
    board: { x: ZERO, y: ZERO, w: f('4'), h: f('4') },
    parts: [
      part('R1', '0', '0', '2', '2'),
      part('R2', '2', '0', '2', '2'),
      part('R3', '0', '2', '2', '2'),
      part('R4', '2', '2', '2', '2'),
    ],
  };
}

/**
 * 6×6 board with five parts in a ring around a centre 2×2 part. The tiling is
 * gap-free and non-overlapping, yet no internal boundary line spans the whole
 * board without crossing a part interior — there is no legal first cut.
 */
export function buildRingLayout(): CutLayout {
  return {
    board: { x: ZERO, y: ZERO, w: f('6'), h: f('6') },
    parts: [
      part('R1', '0', '4', '4', '2'), // [0,4] × [4,6]
      part('R2', '4', '2', '2', '4'), // [4,6] × [2,6]
      part('R3', '2', '0', '4', '2'), // [2,6] × [0,2]
      part('R4', '0', '0', '2', '4'), // [0,2] × [0,4]
      part('R5', '2', '2', '2', '2'), // centre [2,4] × [2,4]
    ],
  };
}

/** A board with deliberate leftover margins, to exercise scrap leaves. */
export function buildScrapLayout(): CutLayout {
  return {
    board: { x: ZERO, y: ZERO, w: f('5'), h: f('4') },
    parts: [part('R1', '1', '1', '2', '2'), part('R2', '3', '1', '1', '2')],
  };
}

/** Fractional coordinates/dimensions to prove no floating point creeps in. */
export function buildFractionLayout(): CutLayout {
  return {
    board: { x: ZERO, y: ZERO, w: f('7/2'), h: f('9/4') },
    parts: [
      part('R1', '0', '0', '7/4', '9/4'),
      part('R2', '7/4', '0', '7/4', '9/8'),
      part('R3', '7/4', '9/8', '7/4', '9/8'),
    ],
  };
}
