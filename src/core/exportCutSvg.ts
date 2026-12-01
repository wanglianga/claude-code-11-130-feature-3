import { Frac } from './fraction';
import {
  CutLayout,
  CutTreeNode,
  ImpossibleEvidence,
  PlanResult,
  rectX2,
  rectY2,
} from './guillotine';

/**
 * Standalone SVG export of a confirmed guillotine plan: the board with every
 * planned through cut, an indented cut tree and the full operation list.
 * Geometry, tree and table are generated from one plan snapshot, and the
 * plan fingerprint is embedded so a stale export can be detected.
 */

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const DRAW_W = 760;
const DRAW_H = 620;
const PAD = 90;
const SIDEBAR_W = 420;

interface View {
  toPx: (x: Frac, y: Frac) => { x: number; y: number };
  scale: number;
}

function buildView(layout: CutLayout): View {
  const num = (v: Frac) => Number(v.n) / Number(v.d);
  const b = layout.board;
  const spanX = Math.max(num(b.w), 1);
  const spanY = Math.max(num(b.h), 1);
  const scale = Math.min((DRAW_W - 2 * PAD) / spanX, (DRAW_H - 2 * PAD) / spanY, 90);
  const usedW = spanX * scale;
  const usedH = spanY * scale;
  const originX = (DRAW_W - usedW) / 2 - num(b.x) * scale;
  const originY = (DRAW_H + usedH) / 2 + num(b.y) * scale;
  return {
    scale,
    toPx: (x, y) => ({ x: originX + num(x) * scale, y: originY - num(y) * scale }),
  };
}

const CUT_COLORS = ['#dc2626', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#65a30d'];

function cutColor(seq: number): string {
  return CUT_COLORS[(seq - 1) % CUT_COLORS.length];
}

function treeLines(node: CutTreeNode, depth: number, out: string[]) {
  const indent = '　'.repeat(depth);
  if (!node.cut) {
    const label = node.leafKind === 'part' ? `成品 ${node.partId ?? ''}` : '余料（整块丢弃）';
    out.push(`${indent}└ ${label}`);
    return;
  }
  const dir = node.cut.dir === 'H' ? '水平' : '竖直';
  out.push(`${indent}├ ${dir}刀 @${node.cut.at.toDisplay()}（刀长 ${node.length.toDisplay()}）`);
  treeLines(node.children[0], depth + 1, out);
  treeLines(node.children[1], depth + 1, out);
}

export interface CutExportOptions {
  title?: string;
  timestamp?: string;
  /** Result of the independent checker, rendered as an explicit verdict. */
  verified?: boolean;
}

export function exportCutSvg(layout: CutLayout, plan: PlanResult, options: CutExportOptions = {}): string {
  const view = buildView(layout);
  const b = layout.board;
  const ts = options.timestamp ?? new Date().toISOString();
  const title = options.title ?? '贯穿裁切计划';
  const totalW = DRAW_W + SIDEBAR_W;
  const totalH = DRAW_H;

  const p0 = view.toPx(b.x, b.y);
  const p1 = view.toPx(rectX2(b), rectY2(b));
  const boardX = Math.min(p0.x, p1.x);
  const boardY = Math.min(p0.y, p1.y);
  const boardW = Math.abs(p1.x - p0.x);
  const boardH = Math.abs(p1.y - p0.y);

  const partGraphics = layout.parts
    .map((p) => {
      const a = view.toPx(p.x, rectY2(p));
      const c = view.toPx(rectX2(p), p.y);
      const w = Math.abs(c.x - a.x);
      const h = Math.abs(c.y - a.y);
      const cx = (a.x + c.x) / 2;
      const cy = (a.y + c.y) / 2;
      return (
        `<g>` +
        `<rect x="${a.x}" y="${a.y}" width="${w}" height="${h}" fill="#dbeafe" stroke="#1d4ed8" stroke-width="1.6"/>` +
        `<text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="13" font-weight="700" fill="#1e3a8a">${escapeXml(p.id)}</text>` +
        `<text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="10" fill="#1e40af">${escapeXml(p.w.toDisplay())}×${escapeXml(p.h.toDisplay())}</text>` +
        `</g>`
      );
    })
    .join('\n  ');

  const cutGraphics = plan.operations
    .map((op) => {
      const color = cutColor(op.seq);
      let x1: number;
      let y1: number;
      let x2: number;
      let y2: number;
      let lx: number;
      let ly: number;
      if (op.dir === 'H') {
        const a = view.toPx(op.board.x, op.at);
        const c = view.toPx(rectX2(op.board), op.at);
        x1 = a.x;
        y1 = a.y;
        x2 = c.x;
        y2 = c.y;
        lx = (x1 + x2) / 2;
        ly = y1 - 6;
      } else {
        const a = view.toPx(op.at, rectY2(op.board));
        const c = view.toPx(op.at, op.board.y);
        x1 = a.x;
        y1 = a.y;
        x2 = c.x;
        y2 = c.y;
        lx = x1 + 8;
        ly = (y1 + y2) / 2;
      }
      return (
        `<g>` +
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2.4" stroke-dasharray="9 5" stroke-linecap="round"/>` +
        `<circle cx="${lx}" cy="${ly}" r="10" fill="${color}"/>` +
        `<text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">${op.seq}</text>` +
        `</g>`
      );
    })
    .join('\n  ');

  const treeText: string[] = [];
  if (plan.tree) treeLines(plan.tree, 0, treeText);

  const opRows = plan.operations
    .map((op) => {
      const dir = op.dir === 'H' ? '水平' : '竖直';
      const axis = op.dir === 'H' ? 'y' : 'x';
      const parts = `[${op.lowParts.join(',')}] / [${op.highParts.join(',')}]`;
      return (
        `<tr>` +
        `<td class="num">${op.seq}</td>` +
        `<td>${dir}</td>` +
        `<td class="num">${axis}=${escapeXml(op.at.toDisplay())}</td>` +
        `<td class="num">${escapeXml(op.length.toDisplay())}</td>` +
        `<td class="parts">${escapeXml(parts)}</td>` +
        `</tr>`
      );
    })
    .join('\n');

  const statusText =
    plan.status === 'optimal'
      ? `已穷尽枚举并核验：最优（先总长度后刀数），共 ${plan.cutCount} 刀，总长度 ${plan.totalLength.toDisplay()}`
      : plan.status === 'exhausted'
        ? `预算耗尽：仅展示完整可行候选，未证最优（共 ${plan.cutCount} 刀，总长度 ${plan.totalLength.toDisplay()}）`
        : plan.status === 'impossible'
          ? '无法贯穿分离：所有首刀及后继均已穷尽'
          : '布局校验未通过，无计划';

  const evidence: ImpossibleEvidence | null = plan.evidence;
  const evidenceRows = evidence
    ? evidence.triedLines
        .map(
          (line) =>
            `<tr><td>${line.dir === 'H' ? '水平' : '竖直'}</td><td class="num">${escapeXml(line.at.toDisplay())}</td><td>${escapeXml(line.blockedBy.join(', '))}</td></tr>`,
        )
        .join('\n')
    : '';

  const metadata = escapeXml(
    JSON.stringify({
      generator: 'guillotine-cut-planner',
      exportedAt: ts,
      fingerprint: plan.fingerprint,
      status: plan.status,
      totalLength: plan.totalLength.toCanonical(),
      cutCount: plan.cutCount,
    }),
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" font-family="'Noto Sans CJK SC','Microsoft YaHei',sans-serif">
  <metadata>${metadata}</metadata>
  <defs>
    <style>
      .sheet { fill: #ffffff; }
      .panel { fill: #f8fafc; }
      td, th { padding: 3px 6px; font-size: 11px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
      th { text-align: left; color: #334155; }
      .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
      .parts { font-size: 10px; color: #475569; }
      .tree { font-size: 11px; fill: #0f172a; }
    </style>
  </defs>
  <rect class="sheet" x="0" y="0" width="${totalW}" height="${totalH}"/>
  <g id="drawing">
    <text x="24" y="34" font-size="18" font-weight="700" fill="#0f172a">${escapeXml(title)}</text>
    <text x="24" y="54" font-size="11" fill="#64748b">贯穿裁切（刀缝为零的教学模型）· 导出时间 ${escapeXml(ts)}</text>
    <rect x="${boardX}" y="${boardY}" width="${boardW}" height="${boardH}" fill="none" stroke="#0f172a" stroke-width="2.6"/>
    ${partGraphics}
    ${cutGraphics}
    <text x="${boardX}" y="${boardY + boardH + 26}" font-size="11" fill="#475569">母板 ${escapeXml(b.w.toDisplay())}×${escapeXml(b.h.toDisplay())} · 零件 ${layout.parts.length} 件 · 红线为贯穿刀序（圆圈数字=刀序）</text>
  </g>
  <g id="sidebar" transform="translate(${DRAW_W}, 0)">
    <rect class="panel" x="0" y="0" width="${SIDEBAR_W}" height="${totalH}"/>
    <text x="18" y="34" font-size="15" font-weight="700" fill="#0f172a">工序清单</text>
    <text x="18" y="56" font-size="11" fill="${plan.status === 'impossible' || plan.status === 'invalid' ? '#b91c1c' : '#047857'}">${escapeXml(statusText)}</text>
    ${
      options.verified !== undefined
        ? `<text x="18" y="74" font-size="11" fill="${options.verified ? '#047857' : '#b91c1c'}">独立检查器逐刀核验：${options.verified ? '通过（成品子板与零件外框逐一相等）' : '未通过'}</text>`
        : ''
    }
    <foreignObject x="12" y="86" width="${SIDEBAR_W - 24}" height="170">
      <div xmlns="http://www.w3.org/1999/xhtml">
        <table>
          <thead><tr><th>刀序</th><th>方向</th><th>切线</th><th>刀长</th><th>低/高侧零件</th></tr></thead>
          <tbody>${opRows || '<tr><td colspan="5">无可行刀序</td></tr>'}</tbody>
        </table>
      </div>
    </foreignObject>
    <text x="18" y="286" font-size="14" font-weight="700" fill="#0f172a">切树</text>
    <foreignObject x="12" y="296" width="${SIDEBAR_W - 24}" height="180">
      <div xmlns="http://www.w3.org/1999/xhtml" class="tree" style="white-space:pre;font-family:monospace;font-size:11px;line-height:1.55;overflow:hidden;">${escapeXml(treeText.join('\n') || '（无切树）')}</div>
    </foreignObject>
    ${
      evidence
        ? `<text x="18" y="500" font-size="13" font-weight="700" fill="#b91c1c">无法贯穿分离的证据</text>
           <text x="18" y="518" font-size="10.5" fill="#7f1d1d">${escapeXml(evidence.message)}</text>
           <foreignObject x="12" y="526" width="${SIDEBAR_W - 24}" height="80">
             <div xmlns="http://www.w3.org/1999/xhtml">
               <table>
                 <thead><tr><th>方向</th><th>坐标</th><th>穿件内部</th></tr></thead>
                 <tbody>${evidenceRows}</tbody>
               </table>
             </div>
           </foreignObject>`
        : ''
    }
  </g>
</svg>
`;
}
