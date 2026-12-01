import { useMemo } from 'react';
import { Frac } from '../../core/fraction';
import {
  CutLayout,
  CutOperation,
  PlanResult,
  rectX2,
  rectY2,
} from '../../core/guillotine';
import type { CutSessionState, FrontierBoard } from '../../app/cutSession';

/**
 * Guillotine board canvas. Exact rationals drive the model; only the pixel
 * projection uses floating point, recomputed from the committed layout.
 */

export interface CutCanvasProps {
  layout: CutLayout;
  plan: PlanResult | null;
  session: CutSessionState | null;
  nextOp: CutOperation | null;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  width: number;
  height: number;
}

interface View {
  toPx: (x: Frac, y: Frac) => { x: number; y: number };
  scale: number;
}

const PAD = 70;

function useView(layout: CutLayout, width: number, height: number): View {
  return useMemo(() => {
    const num = (v: Frac) => Number(v.n) / Number(v.d);
    const b = layout.board;
    const spanX = Math.max(num(b.w), 1);
    const spanY = Math.max(num(b.h), 1);
    const scale = Math.min((width - 2 * PAD) / spanX, (height - 2 * PAD) / spanY, 96);
    const usedW = spanX * scale;
    const usedH = spanY * scale;
    const originX = (width - usedW) / 2 - num(b.x) * scale;
    const originY = (height + usedH) / 2 + num(b.y) * scale;
    return {
      scale,
      toPx: (x, y) => ({ x: originX + num(x) * scale, y: originY - num(y) * scale }),
    };
  }, [layout, width, height]);
}

const SEQ_COLORS = ['#dc2626', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#65a30d'];

function seqColor(seq: number): string {
  return SEQ_COLORS[(seq - 1) % SEQ_COLORS.length];
}

export default function CutCanvas(props: CutCanvasProps) {
  const { layout, plan, session, nextOp, selectedNodeId } = props;
  const view = useView(layout, props.width, props.height);
  const b = layout.board;
  const boardA = view.toPx(b.x, rectY2(b));
  const boardC = view.toPx(rectX2(b), b.y);
  const boardW = boardC.x - boardA.x;
  const boardH = boardC.y - boardA.y;

  const finishedSet = new Set(session?.finishedPartIds ?? []);
  const scrapSet = new Set(session?.scrapNodeIds ?? []);

  const rectPx = (r: { x: Frac; y: Frac; w: Frac; h: Frac }) => {
    const a = view.toPx(r.x, r.y.add(r.h));
    const c = view.toPx(r.x.add(r.w), r.y);
    return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
  };

  const frontierRects = (session?.frontier ?? []).map((fb: FrontierBoard) => {
    const px = rectPx(fb.board);
    const selected = fb.nodeId === selectedNodeId;
    const isLeaf = fb.leafKind !== null;
    const isScrap = scrapSet.has(fb.nodeId);
    return (
      <rect
        key={fb.nodeId}
        x={px.x}
        y={px.y}
        width={px.w}
        height={px.h}
        fill={isScrap ? 'rgba(100,116,139,0.10)' : selected ? 'rgba(37,99,235,0.07)' : 'rgba(15,23,42,0.02)'}
        stroke={selected ? '#2563eb' : isLeaf ? '#047857' : '#64748b'}
        strokeWidth={selected ? 2.4 : 1.2}
        strokeDasharray={isLeaf ? undefined : '6 4'}
        style={{ cursor: 'pointer' }}
        onClick={() => props.onSelectNode(fb.nodeId)}
      >
        <title>{`子板 ${fb.nodeId}：[${fb.board.x.toDisplay()}, ${rectX2(fb.board).toDisplay()}] × [${fb.board.y.toDisplay()}, ${rectY2(fb.board).toDisplay()}]`}</title>
      </rect>
    );
  });

  const partRects = layout.parts.map((p: CutLayout['parts'][number]) => {
    const px = rectPx(p);
    const done = finishedSet.has(p.id);
    return (
      <g key={p.id} pointerEvents="none">
        <rect
          x={px.x}
          y={px.y}
          width={px.w}
          height={px.h}
          fill={done ? '#dcfce7' : '#dbeafe'}
          stroke={done ? '#047857' : '#1d4ed8'}
          strokeWidth={1.6}
        />
        <text x={px.x + px.w / 2} y={px.y + px.h / 2 - 2} textAnchor="middle" fontSize={13} fontWeight={700} fill={done ? '#065f46' : '#1e3a8a'}>
          {p.id}
        </text>
        <text x={px.x + px.w / 2} y={px.y + px.h / 2 + 14} textAnchor="middle" fontSize={10} fill={done ? '#047857' : '#1e40af'}>
          {`${p.w.toDisplay()}×${p.h.toDisplay()}`}
        </text>
        {done && (
          <text x={px.x + px.w - 8} y={px.y + 14} textAnchor="end" fontSize={12} fontWeight={700} fill="#047857">
            ✓
          </text>
        )}
      </g>
    );
  });

  const performedCuts = (session?.history ?? []).map((nodeId, i) => {
    const op = plan?.operations.find((o: CutOperation) => o.nodeId === nodeId);
    if (!op) return null;
    return <CutLine key={nodeId} op={op} view={view} color={seqColor(i + 1)} seq={i + 1} dashed={false} />;
  });

  return (
    <div className="cut-canvas-shell">
      <svg width={props.width} height={props.height}>
        <rect x={0} y={0} width={props.width} height={props.height} fill="#fdfdfe" />
        {/* board outline */}
        <rect x={boardA.x} y={boardA.y} width={boardW} height={boardH} fill="none" stroke="#0f172a" strokeWidth={2.8} />
        {frontierRects}
        {partRects}
        {performedCuts}
        {nextOp && (
          <g className="next-cut">
            <CutLine op={nextOp} view={view} color="#dc2626" seq={nextOp.seq} dashed />
          </g>
        )}
        <text x={boardA.x} y={boardA.y + boardH + 28} fontSize={11.5} fill="#475569">
          {`母板 ${b.w.toDisplay()}×${b.h.toDisplay()} · 零件 ${layout.parts.length} 件`}
          {session ? ` · 已切 ${session.history.length}/${plan?.cutCount ?? 0} 刀` : plan ? ' · 计划已生成，可开始演练' : ''}
        </text>
      </svg>
    </div>
  );
}

function CutLine(props: { op: CutOperation; view: View; color: string; seq: number; dashed: boolean }) {
  const { op, view, color, seq, dashed } = props;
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
    ly = y1 - 9;
  } else {
    const a = view.toPx(op.at, rectY2(op.board));
    const c = view.toPx(op.at, op.board.y);
    x1 = a.x;
    y1 = a.y;
    x2 = c.x;
    y2 = c.y;
    lx = x1 + 11;
    ly = (y1 + y2) / 2;
  }
  return (
    <g pointerEvents="none">
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={color}
        strokeWidth={dashed ? 2.6 : 2.2}
        strokeDasharray={dashed ? '10 6' : undefined}
        strokeLinecap="round"
        className={dashed ? 'cut-next-line' : undefined}
      />
      <circle cx={lx} cy={ly} r={10.5} fill={color} />
      <text x={lx} y={ly + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#ffffff">
        {seq}
      </text>
    </g>
  );
}
