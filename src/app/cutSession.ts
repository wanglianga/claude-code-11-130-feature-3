import { CutOperation, CutTreeNode, Rect } from '../core/guillotine';

/**
 * Guillotine walk-through state machine.
 *
 * The cut tree is fixed once a plan is confirmed. The walk-through only
 * decides WHEN each already-planned cut is applied: a cut is legal in the
 * walk-through iff its node's sub-board is currently on the frontier, i.e.
 * its parent cut has already been performed. Cutting a not-yet-separated
 * sub-board is refused here, independently of the planner.
 */

export interface FrontierBoard {
  nodeId: string;
  board: Rect;
  partIds: string[];
  /** null while the board still needs a cut; 'part'/'scrap' for exposed leaves. */
  leafKind: 'part' | 'scrap' | null;
  partId: string | null;
  depth: number;
}

export interface CutSessionState {
  fingerprint: string;
  tree: CutTreeNode;
  operations: CutOperation[];
  /** Node ids of cuts already performed, in performance order. */
  history: string[];
  /** Frontier node ids (boards that physically exist right now). */
  frontier: FrontierBoard[];
  finishedPartIds: string[];
  scrapNodeIds: string[];
  done: boolean;
}

export function nodeMap(tree: CutTreeNode): Map<string, CutTreeNode> {
  const map = new Map<string, CutTreeNode>();
  const walk = (node: CutTreeNode) => {
    map.set(node.nodeId, node);
    node.children.forEach(walk);
  };
  walk(tree);
  return map;
}

function boardOf(node: CutTreeNode, depth: number): FrontierBoard {
  return {
    nodeId: node.nodeId,
    board: node.board,
    partIds: [...node.partIds],
    leafKind: node.leafKind,
    partId: node.partId,
    depth,
  };
}

export function startSession(tree: CutTreeNode, operations: CutOperation[], fingerprint: string): CutSessionState {
  return {
    fingerprint,
    tree,
    operations,
    history: [],
    frontier: [boardOf(tree, 0)],
    finishedPartIds: [],
    scrapNodeIds: [],
    done: false,
  };
}

export function isOnFrontier(session: CutSessionState, nodeId: string): boolean {
  return session.frontier.some((b) => b.nodeId === nodeId);
}

/** The next planned cut whose sub-board is currently available. */
export function nextAvailableOperation(session: CutSessionState): CutOperation | null {
  const cut = new Set(session.history);
  return session.operations.find((op) => !cut.has(op.nodeId) && isOnFrontier(session, op.nodeId)) ?? null;
}

export function canPerform(session: CutSessionState, nodeId: string): boolean {
  const map = nodeMap(session.tree);
  const node = map.get(nodeId);
  if (!node || !node.cut) return false;
  return isOnFrontier(session, nodeId);
}

/** Apply one planned cut. Throws when the sub-board has not been separated. */
export function performCut(session: CutSessionState, nodeId: string): CutSessionState {
  const map = nodeMap(session.tree);
  const node = map.get(nodeId);
  if (!node) throw new Error(`切树中不存在节点 ${nodeId}`);
  if (!node.cut) throw new Error('该子板已经是成品或余料叶，不能再切');
  const idx = session.frontier.findIndex((b) => b.nodeId === nodeId);
  if (idx < 0) {
    throw new Error('不能在尚未分出的子板上提前裁切：请先完成它的上一级贯穿刀');
  }
  const [low, high] = node.children;
  const depth = session.frontier[idx].depth;
  const frontier = [...session.frontier];
  frontier.splice(idx, 1, boardOf(low, depth + 1), boardOf(high, depth + 1));
  const finishedPartIds = [...session.finishedPartIds];
  const scrapNodeIds = [...session.scrapNodeIds];
  for (const child of [low, high]) {
    if (child.leafKind === 'part' && child.partId) finishedPartIds.push(child.partId);
    if (child.leafKind === 'scrap') scrapNodeIds.push(child.nodeId);
  }
  const history = [...session.history, nodeId];
  return {
    ...session,
    history,
    frontier,
    finishedPartIds,
    scrapNodeIds,
    done: frontier.every((b) => b.leafKind !== null),
  };
}

/** Convenience: apply the next preorder operation that is currently legal. */
export function stepForward(session: CutSessionState): CutSessionState {
  const op = nextAvailableOperation(session);
  if (!op) return session;
  return performCut(session, op.nodeId);
}

export function canUndo(session: CutSessionState): boolean {
  return session.history.length > 0;
}

/** Reverse the last performed cut, restoring its parent board to the frontier. */
export function undoLastCut(session: CutSessionState): CutSessionState {
  if (session.history.length === 0) return session;
  const map = nodeMap(session.tree);
  const lastId = session.history[session.history.length - 1];
  const node = map.get(lastId)!;
  const childIds = new Set(node.children.map((c) => c.nodeId));
  const frontier = session.frontier.filter((b) => !childIds.has(b.nodeId));
  // Re-insert the parent at its original depth (frontier order is display-only).
  frontier.push(boardOf(node, nodeDepth(session.tree, lastId)));
  const finishedPartIds = session.finishedPartIds.filter(
    (id) => !node.children.some((c) => c.leafKind === 'part' && c.partId === id),
  );
  const scrapNodeIds = session.scrapNodeIds.filter((id) => !childIds.has(id));
  return {
    ...session,
    history: session.history.slice(0, -1),
    frontier,
    finishedPartIds,
    scrapNodeIds,
    done: false,
  };
}

function nodeDepth(tree: CutTreeNode, nodeId: string): number {
  let found = -1;
  const walk = (node: CutTreeNode, depth: number) => {
    if (node.nodeId === nodeId) found = depth;
    node.children.forEach((c) => walk(c, depth + 1));
  };
  walk(tree, 0);
  return found < 0 ? 0 : found;
}

export function resetSession(session: CutSessionState): CutSessionState {
  return startSession(session.tree, session.operations, session.fingerprint);
}
