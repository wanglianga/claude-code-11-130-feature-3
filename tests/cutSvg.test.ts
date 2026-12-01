import { describe, expect, it } from 'vitest';
import { buildFourByFourLayout, buildRingLayout, planGuillotine } from '../src/core/guillotine';
import { exportCutSvg } from '../src/core/exportCutSvg';

describe('cut plan SVG export', () => {
  it('embeds the cut tree, operation table and fingerprint for an optimal plan', () => {
    const layout = buildFourByFourLayout();
    const plan = planGuillotine(layout);
    const svg = exportCutSvg(layout, plan, { timestamp: '2026-12-01T00:00:00.000Z', verified: true });
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('工序清单');
    expect(svg).toContain('切树');
    expect(svg).toContain('独立检查器逐刀核验：通过');
    expect(svg).toContain('<metadata>');
    const meta = /<metadata>([\s\S]*?)<\/metadata>/.exec(svg)![1];
    const parsed = JSON.parse(meta.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    expect(parsed.generator).toBe('guillotine-cut-planner');
    expect(parsed.fingerprint).toBe(plan.fingerprint);
    expect(parsed.totalLength).toBe('8');
    expect(parsed.cutCount).toBe(3);
    // Every planned cut is drawn with its sequence badge.
    for (const op of plan.operations) {
      expect(svg).toContain(`>${op.seq}</text>`);
    }
  });

  it('renders the impossibility evidence table for the ring layout', () => {
    const layout = buildRingLayout();
    const plan = planGuillotine(layout);
    const svg = exportCutSvg(layout, plan, { timestamp: '2026-12-01T00:00:00.000Z' });
    expect(plan.status).toBe('impossible');
    expect(svg).toContain('无法贯穿分离');
    expect(svg).toContain('无法贯穿分离的证据');
    expect(svg).toContain('R5');
  });
});
