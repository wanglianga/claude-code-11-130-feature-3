import { describe, expect, it } from 'vitest';
import { Frac, f } from '../src/core/fraction';
import {
  CutLayout,
  CutTreeNode,
  PartSpec,
  buildFourByFourLayout,
  buildFractionLayout,
  buildRingLayout,
  buildScrapLayout,
  enumerateCandidates,
  layoutFingerprint,
  planGuillotine,
  rectX2,
  rectY2,
  validateLayout,
  verifyOperations,
  verifyTree,
} from '../src/core/guillotine';

function part(id: string, x: string, y: string, w: string, h: string): PartSpec {
  return { id, x: f(x), y: f(y), w: f(w), h: f(h) };
}

function simpleBoard(parts: PartSpec[], w = '6', h = '6'): CutLayout {
  return { board: { x: f('0'), y: f('0'), w: f(w), h: f(h) }, parts };
}

describe('guillotine 4×4 tiled board', () => {
  const layout = buildFourByFourLayout();

  it('accepts the layout as non-overlapping and inside the board', () => {
    expect(validateLayout(layout)).toEqual([]);
  });

  it('plans 3 cuts with total through length 8 and an explicit tree', () => {
    const result = planGuillotine(layout);
    expect(result.status).toBe('optimal');
    expect(result.fullyEnumerated).toBe(true);
    expect(result.cutCount).toBe(3);
    expect(result.totalLength.toCanonical()).toBe('8');
    expect(result.operations).toHaveLength(3);
    // First cut spans the whole 4-wide board.
    expect(result.operations[0].length.toCanonical()).toBe('4');
  });

  it('produces a preorder sequence whose first board is always available', () => {
    const result = planGuillotine(layout);
    const check = verifyOperations(layout, result.operations);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    expect(check.cutCount).toBe(3);
    expect(check.totalLength.toCanonical()).toBe('8');
    expect([...check.finishedParts].sort()).toEqual(['R1', 'R2', 'R3', 'R4']);
  });

  it('passes the independent recursive tree checker', () => {
    const result = planGuillotine(layout);
    const check = verifyTree(layout, result.tree!);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
  });

  it('uses candidate coordinates from part boundaries only, excluding board edges', () => {
    const cands = enumerateCandidates(layout.board, layout.parts);
    const coords = cands.map((c) => c.at.toCanonical());
    expect(coords).not.toContain('0');
    expect(coords).not.toContain('4');
    expect(coords).toContain('2');
    // Horizontal candidates are enumerated before vertical ones.
    const dirs = cands.map((c) => c.dir).join('');
    expect(dirs.indexOf('H')).toBeLessThan(dirs.indexOf('V'));
    // The mid lines are legal because every part sits wholly on one side.
    expect(cands.every((c) => c.legal)).toBe(true);
  });
});

describe('guillotine 6×6 ring layout (no legal first cut)', () => {
  const layout = buildRingLayout();

  it('is gap-free, non-overlapping and inside the board', () => {
    expect(validateLayout(layout)).toEqual([]);
    const area = layout.parts.reduce((acc, p) => acc.add(p.w.mul(p.h)), f('0'));
    expect(area.toCanonical()).toBe('36');
  });

  it('rejects the layout with evidence after exhausting every first cut', () => {
    const result = planGuillotine(layout);
    expect(result.status).toBe('impossible');
    expect(result.fullyEnumerated).toBe(true);
    expect(result.tree).toBeNull();
    expect(result.evidence).not.toBeNull();
    // Every candidate is a real internal part boundary, and all are blocked.
    expect(result.evidence!.triedLines.length).toBeGreaterThan(0);
    expect(result.evidence!.triedLines.every((line) => !line.legal && line.blockedBy.length > 0)).toBe(true);
  });

  it('names the parts whose interiors each attempted line crosses', () => {
    const result = planGuillotine(layout);
    const h2 = result.evidence!.triedLines.find((line) => line.dir === 'H' && line.at.eq(f('2')))!;
    const v2 = result.evidence!.triedLines.find((line) => line.dir === 'V' && line.at.eq(f('2')))!;
    // y=2 runs along R5's bottom edge (edge contact is allowed) but crosses R4's interior.
    expect(h2.blockedBy).toEqual(['R4']);
    // x=2 runs along R5's/R4's edges but crosses R1's interior.
    expect(v2.blockedBy).toEqual(['R1']);
  });
});

describe('layout validation failures', () => {
  it('flags a missing part list', () => {
    const result = planGuillotine(simpleBoard([]));
    expect(result.status).toBe('invalid');
    expect(result.validationErrors.join(' ')).toContain('缺件');
  });

  it('flags duplicate part identities', () => {
    const issues = validateLayout(
      simpleBoard([part('R1', '0', '0', '1', '1'), part('R1', '2', '2', '1', '1')]),
    );
    expect(issues.some((i) => i.code === 'duplicate-part')).toBe(true);
  });

  it('flags out-of-board parts', () => {
    const issues = validateLayout(simpleBoard([part('R1', '5', '5', '2', '2')]));
    expect(issues.some((i) => i.code === 'out-of-board')).toBe(true);
  });

  it('flags interior overlap but allows edge touching', () => {
    const overlap = validateLayout(
      simpleBoard([part('R1', '0', '0', '2', '2'), part('R2', '1', '1', '2', '2')]),
    );
    expect(overlap.some((i) => i.code === 'overlap')).toBe(true);
    const touching = validateLayout(
      simpleBoard([part('R1', '0', '0', '2', '2'), part('R2', '2', '0', '2', '2')], '4'),
    );
    expect(touching).toEqual([]);
  });

  it('rejects non-positive board or part dimensions', () => {
    expect(validateLayout(simpleBoard([part('R1', '0', '0', '0', '1')])).some((i) => i.code === 'bad-part')).toBe(true);
    expect(
      validateLayout({ board: { x: f('0'), y: f('0'), w: f('0'), h: f('1') }, parts: [part('R1', '0', '0', '0', '1')] })
        .some((i) => i.code === 'bad-board'),
    ).toBe(true);
  });
});

describe('first cut must not cross a part interior', () => {
  it('finds no legal cut when every boundary line crosses a part', () => {
    // Two parts stacked so the only internal horizontal boundary (y=3) is
    // legal, but craft the inverse: parts spanning every internal line.
    const layout = simpleBoard(
      [
        part('A', '0', '0', '6', '2'),
        part('B', '0', '2', '3', '4'),
        part('C', '3', '4', '3', '2'),
      ],
      '6',
      '6',
    );
    const cands = enumerateCandidates(layout.board, layout.parts);
    // y=2 and y=4 are internal boundaries; x=3 is too. At least one must be
    // blocked, and the planner must never emit a blocked cut.
    const result = planGuillotine(layout);
    expect(cands.some((c) => !c.legal)).toBe(true);
    if (result.status === 'optimal') {
      const inside = (op: (typeof result.operations)[number], p: PartSpec) =>
        p.x.cmp(op.board.x) >= 0 &&
        p.y.cmp(op.board.y) >= 0 &&
        rectX2(p).cmp(rectX2(op.board)) <= 0 &&
        rectY2(p).cmp(rectY2(op.board)) <= 0;
      for (const op of result.operations) {
        const blocked = layout.parts
          .filter((p) => inside(op, p))
          .filter((p) =>
            op.dir === 'H' ? p.y.cmp(op.at) < 0 && op.at.cmp(rectY2(p)) < 0 : p.x.cmp(op.at) < 0 && op.at.cmp(rectX2(p)) < 0,
          );
        expect(blocked).toEqual([]);
      }
      expect(verifyOperations(layout, result.operations).ok).toBe(true);
    } else {
      expect(result.status).toBe('impossible');
      expect(result.fullyEnumerated).toBe(true);
    }
    expect(cands.length).toBeGreaterThan(0);
  });
});

describe('scrap and fractional layouts', () => {
  it('keeps leftover material as scrap leaves, never as a fake product', () => {
    const layout = buildScrapLayout();
    const result = planGuillotine(layout);
    expect(result.status).toBe('optimal');
    const check = verifyTree(layout, result.tree!);
    expect(check.ok).toBe(true);
    expect(check.scrapBoards.length).toBeGreaterThan(0);
    const scrapArea = check.scrapBoards.reduce((acc, r) => acc.add(r.w.mul(r.h)), f('0'));
    const partArea = layout.parts.reduce((acc, p) => acc.add(p.w.mul(p.h)), f('0'));
    expect(scrapArea.add(partArea).toCanonical()).toBe('20'); // 5×4 board
  });

  it('plans exactly over fractional coordinates', () => {
    const layout = buildFractionLayout();
    expect(validateLayout(layout)).toEqual([]);
    const result = planGuillotine(layout);
    expect(result.status).toBe('optimal');
    expect(verifyTree(layout, result.tree!).ok).toBe(true);
    expect(verifyOperations(layout, result.operations).ok).toBe(true);
    // Vertical split at x = 7/4 runs the full board height 9/4.
    expect(result.operations[0].dir).toBe('V');
    expect(result.operations[0].at.eq(f('7/4'))).toBe(true);
    expect(result.operations[0].length.eq(f('9/4'))).toBe(true);
  });
});

describe('search budget', () => {
  it('reports exhausted (not optimal, not impossible) when the budget runs out', () => {
    const layout = buildFourByFourLayout();
    const result = planGuillotine(layout, { budget: 1 });
    expect(result.status).toBe('exhausted');
    expect(result.fullyEnumerated).toBe(false);
    // A partial candidate, when present, is a complete feasible tree for some branch.
    if (result.tree) {
      expect(verifyTree(layout, result.tree).ok).toBe(true);
    }
  });

  it('still proves impossibility when the budget is generous', () => {
    const result = planGuillotine(buildRingLayout(), { budget: 500 });
    expect(result.status).toBe('impossible');
    expect(result.fullyEnumerated).toBe(true);
  });

  it('only ever returns a complete, verifiable tree when the budget is cut short', () => {
    const scrap = buildScrapLayout();
    for (const budget of [1, 2, 3, 5, 10, 1000]) {
      const result = planGuillotine(scrap, { budget });
      if (result.tree) {
        // A partial-result tree must still be a FULL feasible cut tree whose
        // every leaf is a real part/scrap leaf — never a half-finished board.
        expect(verifyTree(scrap, result.tree).ok).toBe(true);
        expect(verifyOperations(scrap, result.operations).ok).toBe(true);
      } else {
        expect(result.status).toBe('exhausted');
      }
      if (budget >= 1000) expect(result.status).toBe('optimal');
    }
  });

  it('bubbles impossibility from a descendant after a legal root first cut', () => {
    // Left full-height strip A makes x=2 a legal first cut; the 6×6 region to
    // its right is the ring layout shifted by +2, which is itself uncuttable.
    const ring = buildRingLayout();
    const layout: CutLayout = {
      board: { x: f('0'), y: f('0'), w: f('8'), h: f('6') },
      parts: [
        part('A', '0', '0', '2', '6'),
        ...ring.parts.map((p) => ({ ...p, id: `S-${p.id}`, x: p.x.add(f('2')) })),
      ],
    };
    expect(validateLayout(layout)).toEqual([]);
    const result = planGuillotine(layout);
    expect(result.status).toBe('impossible');
    expect(result.fullyEnumerated).toBe(true);
    expect(result.tree).toBeNull();
    // The evidence is anchored at the failing descendant sub-board x∈[2,8].
    expect(result.evidence!.board.x.eq(f('2'))).toBe(true);
    expect(result.evidence!.triedLines.length).toBeGreaterThan(0);
  });
});

describe('independent checker catches tampered trees', () => {
  function cloneFrac(v: unknown): Frac {
    const { n, d } = v as { n: bigint; d: bigint };
    return Frac.of(n, d);
  }

  function tamper(tree: CutTreeNode): CutTreeNode {
    // Rebuild a structurally identical tree with fresh Frac instances.
    const cloneRect = (r: CutTreeNode['board']) => ({
      x: cloneFrac(r.x),
      y: cloneFrac(r.y),
      w: cloneFrac(r.w),
      h: cloneFrac(r.h),
    });
    const walk = (node: CutTreeNode): CutTreeNode => ({
      ...node,
      board: cloneRect(node.board),
      length: cloneFrac(node.length),
      cut: node.cut ? { dir: node.cut.dir, at: cloneFrac(node.cut.at) } : null,
      children: node.children.map(walk),
    });
    return walk(tree);
  }

  it('rejects a part leaf whose board still carries a margin', () => {
    const result = planGuillotine(buildFourByFourLayout());
    const tree = tamper(result.tree!);
    const leaf = findPartLeaf(tree, 'R1');
    leaf.board = { ...leaf.board, w: leaf.board.w.add(f('1')) };
    const check = verifyTree(buildFourByFourLayout(), tree);
    expect(check.ok).toBe(false);
    expect(check.errors.join(' ')).toContain('余边');
  });

  it('rejects an operation on a sub-board that was never separated', () => {
    const result = planGuillotine(buildFourByFourLayout());
    const ops = result.operations;
    // Reorder so a descendant cut appears before its parent board exists.
    const reordered = [ops[1], { ...ops[0], seq: 2 }, { ...ops[2], seq: 3 }].map((op, i) => ({ ...op, seq: i + 1 }));
    const check = verifyOperations(buildFourByFourLayout(), reordered);
    expect(check.ok).toBe(false);
    expect(check.errors.join(' ')).toContain('尚未分出');
  });
});

describe('plan fingerprint invalidation', () => {
  it('changes when any part position or size changes', () => {
    const a = buildFourByFourLayout();
    const b: CutLayout = {
      ...a,
      parts: a.parts.map((p) => (p.id === 'R1' ? { ...p, w: f('1') } : p)),
    };
    expect(layoutFingerprint(a)).not.toBe(layoutFingerprint(b));
  });
});

function findPartLeaf(node: CutTreeNode, partId: string): CutTreeNode {
  if (node.leafKind === 'part' && node.partId === partId) return node;
  for (const child of node.children) {
    const found = findPartLeaf(child, partId);
    if (found) return found;
  }
  throw new Error(`leaf ${partId} not found`);
}
