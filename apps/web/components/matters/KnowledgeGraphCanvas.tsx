"use client";

import {
  BookOpen,
  GitBranch,
  Maximize2,
  Move,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import {
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Badge } from "@/components/ui/Badge";
import { IconButton } from "@/components/ui/IconButton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import type {
  LegalKnowledgeGraphEdge,
  LegalKnowledgeGraphNode,
} from "@/lib/api/schemas";
import { cn } from "@/lib/cn";
import { codeLabel } from "@/lib/display-labels";

type NodeFilter = "all" | LegalKnowledgeGraphNode["node_type"];

type Point = { x: number; y: number };

type Selection =
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string }
  | null;

type NodeStyle = {
  fill: string;
  stroke: string;
  text: string;
  badgeBg: string;
  shortTag: string;
  layer: number;
};

const NODE_STYLES: Record<LegalKnowledgeGraphNode["node_type"], NodeStyle> = {
  matter: {
    fill: "#1e3a5f",
    stroke: "#0f233f",
    text: "#ffffff",
    badgeBg: "bg-[var(--color-ink-2)] text-white border-[var(--color-ink)]",
    shortTag: "Matter",
    layer: 0,
  },
  legal_source: {
    fill: "#ecfdf5",
    stroke: "#059669",
    text: "#065f46",
    badgeBg: "bg-[var(--color-success-50)] text-[var(--color-success-900)] border-[var(--color-success-300)]",
    shortTag: "Legal source",
    layer: 1,
  },
  statute_or_issue: {
    fill: "#f0fdfa",
    stroke: "#0d9488",
    text: "#115e59",
    badgeBg: "bg-[var(--color-success-50)] text-[var(--color-success-900)] border-[var(--color-success-300)]",
    shortTag: "Statute / issue",
    layer: 1,
  },
  proceeding_signal: {
    fill: "#eff6ff",
    stroke: "#2563eb",
    text: "#1e40af",
    badgeBg: "bg-[var(--color-brand-50)] text-[var(--color-brand-900)] border-[var(--color-brand-300)]",
    shortTag: "Proceeding signal",
    layer: 1,
  },
  bench_context: {
    fill: "#f5f3ff",
    stroke: "#7c3aed",
    text: "#5b21b6",
    badgeBg: "bg-[var(--color-brand-50)] text-[var(--color-brand-900)] border-[var(--color-brand-300)]",
    shortTag: "Bench context",
    layer: 1,
  },
  affidavit_statement: {
    fill: "#fffbeb",
    stroke: "#d97706",
    text: "#92400e",
    badgeBg: "text-[var(--color-warning-700)] border-[var(--color-line)]",
    shortTag: "Affidavit statement",
    layer: 2,
  },
  affidavit_question: {
    fill: "#fff7ed",
    stroke: "#ea580c",
    text: "#9a3412",
    badgeBg: "text-[var(--color-warning-700)] border-[var(--color-line)]",
    shortTag: "Affidavit question",
    layer: 2,
  },
  mock_hearing_question: {
    fill: "#fdf2f8",
    stroke: "#db2777",
    text: "#9d174d",
    badgeBg: "text-[var(--color-danger-700)] border-[var(--color-line)]",
    shortTag: "Hearing question",
    layer: 2,
  },
  mock_hearing_response: {
    fill: "#fef2f2",
    stroke: "#dc2626",
    text: "#991b1b",
    badgeBg: "text-[var(--color-danger-700)] border-[var(--color-line)]",
    shortTag: "Hearing response",
    layer: 2,
  },
  predictive_signal: {
    fill: "#f0f9ff",
    stroke: "#0284c7",
    text: "#075985",
    badgeBg: "bg-[var(--color-brand-50)] text-[var(--color-brand-900)] border-[var(--color-brand-300)]",
    shortTag: "Predictive signal",
    layer: 2,
  },
  review_action: {
    fill: "#f8fafc",
    stroke: "#475569",
    text: "#1e293b",
    badgeBg: "bg-[var(--color-bg-3)] text-[var(--color-ink)] border-[var(--color-rule)]",
    shortTag: "Review action",
    layer: 2,
  },
};

const VIEWBOX_WIDTH = 960;
const VIEWBOX_HEIGHT = 560;
const NODE_WIDTH = 168;
const NODE_HEIGHT = 56;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.4;

function computeInitialPositions(
  nodes: LegalKnowledgeGraphNode[],
): Record<string, Point> {
  const positions: Record<string, Point> = {};
  if (nodes.length === 0) return positions;

  const cx = VIEWBOX_WIDTH / 2;
  const cy = VIEWBOX_HEIGHT / 2;

  const layers = new Map<number, LegalKnowledgeGraphNode[]>();
  for (const node of nodes) {
    const layer = NODE_STYLES[node.node_type]?.layer ?? 2;
    const bucket = layers.get(layer) ?? [];
    bucket.push(node);
    layers.set(layer, bucket);
  }

  const centerNodes = layers.get(0) ?? [];
  const innerNodes = layers.get(1) ?? [];
  const outerNodes = layers.get(2) ?? [];

  if (centerNodes.length === 1) {
    positions[centerNodes[0].id] = { x: cx, y: cy };
  } else {
    centerNodes.forEach((node, idx) => {
      const offset = (idx - (centerNodes.length - 1) / 2) * 190;
      positions[node.id] = { x: cx + offset, y: cy };
    });
  }

  const placeRing = (ringNodes: LegalKnowledgeGraphNode[], rx: number, ry: number, angleOffset: number) => {
    const total = ringNodes.length;
    if (total === 0) return;
    const scale = total > 8 ? 1 + (total - 8) * 0.06 : 1;
    ringNodes.forEach((node, idx) => {
      const angle = angleOffset + (2 * Math.PI * idx) / total;
      positions[node.id] = {
        x: Math.round(cx + Math.cos(angle) * rx * scale),
        y: Math.round(cy + Math.sin(angle) * ry * scale),
      };
    });
  };

  if (centerNodes.length === 0 && innerNodes.length > 0 && outerNodes.length === 0) {
    placeRing(innerNodes, 240, 175, -Math.PI / 2);
  } else {
    placeRing(innerNodes, 235, 160, -Math.PI / 2);
    placeRing(outerNodes, 380, 230, -Math.PI / 2 + Math.PI / Math.max(outerNodes.length, 4));
  }

  return positions;
}

function truncateLabel(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  return `${value.slice(0, maxLen - 1).trimEnd()}…`;
}

function edgeGeometry(
  from: Point,
  to: Point,
  parallelIndex: number,
  parallelCount: number,
): { path: string; labelPos: Point } {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 1) {
    // Self-loop edge: render a crisp loop above the node so arrowheads & labels stay visible.
    const loopOffset = 46 + parallelIndex * 22;
    const startX = from.x - 24;
    const startY = from.y - NODE_HEIGHT / 2;
    const endX = from.x + 24;
    const endY = from.y - NODE_HEIGHT / 2;
    const ctrlY = startY - loopOffset * 1.45;
    return {
      path: `M ${startX} ${startY} C ${startX - 24} ${ctrlY}, ${endX + 24} ${ctrlY}, ${endX} ${endY}`,
      labelPos: { x: from.x, y: startY - loopOffset },
    };
  }

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  // Clip line endpoints cleanly to the node card perimeter so arrowheads touch the border.
  const clipDist = (vx: number, vy: number): number => {
    const hw = NODE_WIDTH / 2 + 6;
    const hh = NODE_HEIGHT / 2 + 6;
    const tx = Math.abs(vx) > 1e-4 ? hw / Math.abs(vx) : Number.POSITIVE_INFINITY;
    const ty = Math.abs(vy) > 1e-4 ? hh / Math.abs(vy) : Number.POSITIVE_INFINITY;
    return Math.min(tx, ty);
  };

  const padStart = clipDist(ux, uy);
  const padEnd = clipDist(-ux, -uy);
  const sx = from.x + ux * padStart;
  const sy = from.y + uy * padStart;
  const ex = to.x - ux * padEnd;
  const ey = to.y - uy * padEnd;

  const spread =
    parallelCount > 1
      ? (parallelIndex - (parallelCount - 1) / 2) * 52
      : 0;
  const mx = (sx + ex) / 2 - uy * spread;
  const my = (sy + ey) / 2 + ux * spread;

  if (spread === 0) {
    return {
      path: `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      labelPos: { x: mx, y: my },
    };
  }

  // Quadratic Bézier midpoint at t = 0.5 lies halfway between chord midpoint and control point.
  const labelX = 0.25 * sx + 0.5 * mx + 0.25 * ex;
  const labelY = 0.25 * sy + 0.5 * my + 0.25 * ey;
  return {
    path: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    labelPos: { x: labelX, y: labelY },
  };
}

export function knowledgeGraphSourceHref(
  sourceType: LegalKnowledgeGraphNode["source_type"],
  sourceId: string,
  matterId: string,
  label: string,
): string | null {
  switch (sourceType) {
    case "matter":
      return `/app/matters/${matterId}`;
    case "matter_court_order":
    case "matter_proceeding_signal":
      return `/app/matters/${matterId}/timeline`;
    case "matter_document":
    case "matter_attachment_chunk":
    case "affidavit_statement":
    case "affidavit_question":
      return `/app/matters/${matterId}/documents`;
    case "mock_hearing_session":
    case "mock_hearing_question":
    case "mock_hearing_response":
      return `/app/matters/${matterId}/hearings`;
    case "predictive_signal_item":
    case "predictive_signal_run":
    case "aggregate_snapshot":
      return `/app/matters/${matterId}/predictive-intelligence`;
    case "litigation_intelligence_review_action":
      return `/app/matters/${matterId}/litigation-intelligence`;
    case "authority_document": {
      const query = label || sourceId;
      const params = new URLSearchParams({ q: query });
      return `/app/research?${params.toString()}`;
    }
    case "unavailable":
      return null;
  }
}

export function KnowledgeGraphCanvas({
  nodes,
  edges,
  matterId,
  filter,
  onFilterChange,
  externalSelectedEdgeId,
}: {
  nodes: LegalKnowledgeGraphNode[];
  edges: LegalKnowledgeGraphEdge[];
  matterId: string;
  filter: NodeFilter;
  onFilterChange: (next: NodeFilter) => void;
  externalSelectedEdgeId?: string | null;
}) {
  const [positions, setPositions] = useState<Record<string, Point>>(() =>
    computeInitialPositions(nodes),
  );
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [selection, setSelection] = useState<Selection>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<
    | {
        mode: "node";
        nodeId: string;
        startClient: Point;
        startPos: Point;
        moved: boolean;
      }
    | {
        mode: "pan";
        startClient: Point;
        startPan: Point;
        moved: boolean;
      }
    | null
  >(null);

  const nodeIdsSignature = useMemo(
    () => nodes.map((node) => node.id).join("|"),
    [nodes],
  );

  useEffect(() => {
    setPositions((prev) => {
      const initial = computeInitialPositions(nodes);
      const next: Record<string, Point> = {};
      for (const node of nodes) {
        next[node.id] = prev[node.id] ?? initial[node.id];
      }
      return next;
    });
  }, [nodeIdsSignature, nodes]);

  useEffect(() => {
    if (externalSelectedEdgeId) {
      setSelection({ kind: "edge", id: externalSelectedEdgeId });
    }
  }, [externalSelectedEdgeId]);

  const nodesById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );

  const nodeTypeCounts = useMemo(() => {
    const counts = new Map<LegalKnowledgeGraphNode["node_type"], number>();
    for (const node of nodes) {
      counts.set(node.node_type, (counts.get(node.node_type) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [nodes]);

  // Keep every edge between existing nodes connected. When filtering by a node
  // type, keep matching nodes prominent and directly connected neighbors dimmed
  // so no relationship becomes dangling or disconnected.
  const { visibleNodes, primaryNodeIds, visibleEdges } = useMemo(() => {
    const validEdges = edges.filter(
      (edge) => nodesById.has(edge.from_node_id) && nodesById.has(edge.to_node_id),
    );
    if (filter === "all") {
      return {
        visibleNodes: nodes,
        primaryNodeIds: new Set(nodes.map((node) => node.id)),
        visibleEdges: validEdges,
      };
    }
    const matchingIds = new Set(
      nodes.filter((node) => node.node_type === filter).map((node) => node.id),
    );
    const incidentEdges = validEdges.filter(
      (edge) => matchingIds.has(edge.from_node_id) || matchingIds.has(edge.to_node_id),
    );
    const visibleIdSet = new Set(matchingIds);
    for (const edge of incidentEdges) {
      visibleIdSet.add(edge.from_node_id);
      visibleIdSet.add(edge.to_node_id);
    }
    return {
      visibleNodes: nodes.filter((node) => visibleIdSet.has(node.id)),
      primaryNodeIds: matchingIds,
      visibleEdges: incidentEdges,
    };
  }, [edges, filter, nodes, nodesById]);

  const edgeRenderItems = useMemo(() => {
    const pairCounts = new Map<string, number>();
    const pairSeen = new Map<string, number>();
    const pairKey = (edge: LegalKnowledgeGraphEdge) =>
      edge.from_node_id <= edge.to_node_id
        ? `${edge.from_node_id}::${edge.to_node_id}`
        : `${edge.to_node_id}::${edge.from_node_id}`;

    for (const edge of visibleEdges) {
      const key = pairKey(edge);
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    }

    return visibleEdges.map((edge) => {
      const key = pairKey(edge);
      const index = pairSeen.get(key) ?? 0;
      pairSeen.set(key, index + 1);
      const total = pairCounts.get(key) ?? 1;
      const from = positions[edge.from_node_id] ?? { x: VIEWBOX_WIDTH / 2, y: VIEWBOX_HEIGHT / 2 };
      const to = positions[edge.to_node_id] ?? { x: VIEWBOX_WIDTH / 2, y: VIEWBOX_HEIGHT / 2 };
      const geom = edgeGeometry(from, to, index, total);
      return { edge, geom };
    });
  }, [positions, visibleEdges]);

  const selectedNode =
    selection?.kind === "node" ? nodesById.get(selection.id) ?? null : null;
  const selectedEdge =
    selection?.kind === "edge"
      ? edges.find((edge) => edge.id === selection.id) ?? null
      : null;

  const connectedEdgesForSelectedNode = useMemo(() => {
    if (!selectedNode) return [];
    return edges.filter(
      (edge) =>
        edge.from_node_id === selectedNode.id || edge.to_node_id === selectedNode.id,
    );
  }, [edges, selectedNode]);

  function clientDeltaToGraphDelta(dxClient: number, dyClient: number): Point {
    const svg = svgRef.current;
    if (!svg) return { x: dxClient / zoom, y: dyClient / zoom };
    const rect = svg.getBoundingClientRect();
    const scaleX = rect.width > 0 ? VIEWBOX_WIDTH / rect.width : 1;
    const scaleY = rect.height > 0 ? VIEWBOX_HEIGHT / rect.height : 1;
    return {
      x: (dxClient * scaleX) / zoom,
      y: (dyClient * scaleY) / zoom,
    };
  }

  function handleBackgroundPointerDown(event: PointerEvent<SVGSVGElement>) {
    if ((event.target as HTMLElement | SVGElement).closest("[data-kg-interactive='true']")) {
      return;
    }
    dragRef.current = {
      mode: "pan",
      startClient: { x: event.clientX, y: event.clientY },
      startPan: { ...pan },
      moved: false,
    };
    if (typeof event.currentTarget.setPointerCapture === "function") {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may be unavailable in synthetic environments.
      }
    }
  }

  function handleNodePointerDown(
    event: PointerEvent<SVGGElement>,
    nodeId: string,
  ) {
    event.stopPropagation();
    const startPos = positions[nodeId] ?? { x: VIEWBOX_WIDTH / 2, y: VIEWBOX_HEIGHT / 2 };
    dragRef.current = {
      mode: "node",
      nodeId,
      startClient: { x: event.clientX, y: event.clientY },
      startPos: { ...startPos },
      moved: false,
    };
    if (typeof svgRef.current?.setPointerCapture === "function") {
      try {
        svgRef.current.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in unit tests do not require pointer capture.
      }
    }
  }

  function handlePointerMove(event: PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const dxClient = event.clientX - drag.startClient.x;
    const dyClient = event.clientY - drag.startClient.y;
    if (Math.hypot(dxClient, dyClient) >= 3) {
      drag.moved = true;
    }
    if (drag.mode === "node") {
      const delta = clientDeltaToGraphDelta(dxClient, dyClient);
      setPositions((prev) => ({
        ...prev,
        [drag.nodeId]: {
          x: Math.round(drag.startPos.x + delta.x),
          y: Math.round(drag.startPos.y + delta.y),
        },
      }));
    } else if (drag.mode === "pan") {
      const svg = svgRef.current;
      const rect = svg?.getBoundingClientRect();
      const scaleX = rect && rect.width > 0 ? VIEWBOX_WIDTH / rect.width : 1;
      const scaleY = rect && rect.height > 0 ? VIEWBOX_HEIGHT / rect.height : 1;
      setPan({
        x: Math.round(drag.startPan.x + dxClient * scaleX),
        y: Math.round(drag.startPan.y + dyClient * scaleY),
      });
    }
  }

  function handlePointerUp(event: PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (typeof event.currentTarget.releasePointerCapture === "function") {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if capture was not set.
      }
    }
    if (drag?.mode === "node" && !drag.moved) {
      setSelection({ kind: "node", id: drag.nodeId });
    }
  }

  function handleWheel(event: WheelEvent<SVGSVGElement>) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    setZoom((prev) => Number(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev * factor)).toFixed(2)));
  }

  function handleZoomIn() {
    setZoom((prev) => Number(Math.min(MAX_ZOOM, prev + 0.2).toFixed(2)));
  }

  function handleZoomOut() {
    setZoom((prev) => Number(Math.max(MIN_ZOOM, prev - 0.2).toFixed(2)));
  }

  function handleResetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPositions(computeInitialPositions(nodes));
  }

  function handleKeySelect(
    event: KeyboardEvent<SVGGElement>,
    nextSelection: Selection,
  ) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setSelection(nextSelection);
    }
  }

  const transformAttr = `translate(${(VIEWBOX_WIDTH / 2 + pan.x).toFixed(1)}, ${(VIEWBOX_HEIGHT / 2 + pan.y).toFixed(1)}) scale(${zoom}) translate(${(-VIEWBOX_WIDTH / 2).toFixed(1)}, ${(-VIEWBOX_HEIGHT / 2).toFixed(1)})`;

  return (
    <div
      className="grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(20rem,0.75fr)]"
      data-testid="knowledge-graph-canvas-wrapper"
    >
      <Card data-testid="knowledge-graph-canvas">
        <CardHeader className="gap-3">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <CardTitle className="text-base">Interactive visual graph</CardTitle>
              <CardDescription>
                Directed relationships across matter artifacts and sources. Drag
                nodes to rearrange, drag background to pan, or select any node or
                arrow to inspect its source provenance.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filter}
                onChange={(event) => onFilterChange(event.target.value as NodeFilter)}
                className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                aria-label="Filter visual graph by node type"
                data-testid="knowledge-graph-canvas-filter"
              >
                <option value="all">All node types ({nodes.length})</option>
                {nodeTypeCounts.map(([type, count]) => (
                  <option key={type} value={type}>
                    {codeLabel(type)} ({count})
                  </option>
                ))}
              </select>
              <div className="inline-flex items-center rounded-md border border-[var(--color-line)] bg-white">
                <IconButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleZoomOut}
                  label="Zoom out"
                  data-testid="knowledge-graph-zoom-out"
                >
                  <ZoomOut className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
                <span
                  className="min-w-12 px-1 text-center tabular-nums text-xs text-[var(--color-ink-2)]"
                  data-testid="knowledge-graph-zoom-value"
                >
                  {Math.round(zoom * 100)}%
                </span>
                <IconButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleZoomIn}
                  label="Zoom in"
                  data-testid="knowledge-graph-zoom-in"
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
                <IconButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResetView}
                  label="Reset graph view"
                  data-testid="knowledge-graph-zoom-reset"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
              </div>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center gap-1.5"
            aria-label="Node type legend"
            data-testid="knowledge-graph-legend"
          >
            <button
              type="button"
              onClick={() => onFilterChange("all")}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs font-medium transition",
                filter === "all"
                  ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-white"
                  : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)] hover:border-[var(--color-ink)]",
              )}
            >
              All ({nodes.length})
            </button>
            {nodeTypeCounts.map(([type, count]) => {
              const style = NODE_STYLES[type];
              const active = filter === type;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => onFilterChange(active ? "all" : type)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition",
                    style.badgeBg,
                    active ? "ring-2 ring-[var(--color-brand-700)] ring-offset-1" : "opacity-90 hover:opacity-100",
                  )}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: style.stroke }}
                    aria-hidden
                  />
                  <span>{codeLabel(type)}</span>
                  <span className="tabular-nums text-xs">({count})</span>
                </button>
              );
            })}
          </div>
        </CardHeader>

        <CardContent className="space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--color-mute)]">
            <span className="inline-flex items-center gap-1">
              <Move className="h-3 w-3" aria-hidden />
              Showing {visibleNodes.length} of {nodes.length} nodes ·{" "}
              {visibleEdges.length} of {edges.length} relationships
            </span>
            <span>Click any node or edge arrow for source provenance</span>
          </div>

          <div className="relative overflow-hidden rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)]">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
              className="h-[30rem] w-full select-none touch-none cursor-grab active:cursor-grabbing"
              role="img"
              aria-label="Legal knowledge graph visualization"
              data-testid="knowledge-graph-svg"
              onPointerDown={handleBackgroundPointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={handleWheel}
            >
              <defs>
                <marker
                  id="kg-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                </marker>
                <marker
                  id="kg-arrow-selected"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="8"
                  markerHeight="8"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#0f766e" />
                </marker>
              </defs>

              <g transform={transformAttr} data-testid="knowledge-graph-viewport">
                {edgeRenderItems.map(({ edge, geom }) => {
                  const isSelected =
                    selection?.kind === "edge" && selection.id === edge.id;
                  const isConnectedToSelectedNode =
                    selection?.kind === "node" &&
                    (edge.from_node_id === selection.id ||
                      edge.to_node_id === selection.id);
                  const emphasized = isSelected || isConnectedToSelectedNode;
                  const edgeLabelText = truncateLabel(
                    edge.label || codeLabel(edge.edge_type),
                    30,
                  );
                  const pillWidth = Math.max(76, edgeLabelText.length * 6.2 + 16);

                  return (
                    <g
                      key={edge.id}
                      data-kg-interactive="true"
                      data-testid={`kg-edge-${edge.id}`}
                      data-from-node-id={edge.from_node_id}
                      data-to-node-id={edge.to_node_id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Relationship ${edge.label || codeLabel(edge.edge_type)}`}
                      className="cursor-pointer focus:outline-none"
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelection({ kind: "edge", id: edge.id });
                      }}
                      onKeyDown={(event) =>
                        handleKeySelect(event, { kind: "edge", id: edge.id })
                      }
                    >
                      <path
                        d={geom.path}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                      />
                      <path
                        d={geom.path}
                        fill="none"
                        stroke={emphasized ? "#0f766e" : "#64748b"}
                        strokeWidth={emphasized ? 2.5 : 1.5}
                        markerEnd={
                          emphasized ? "url(#kg-arrow-selected)" : "url(#kg-arrow)"
                        }
                        data-testid={`kg-edge-path-${edge.id}`}
                      />
                      <g
                        transform={`translate(${geom.labelPos.x.toFixed(1)}, ${geom.labelPos.y.toFixed(1)})`}
                      >
                        <rect
                          x={-pillWidth / 2}
                          y={-10}
                          width={pillWidth}
                          height={20}
                          rx={10}
                          fill={emphasized ? "#f0fdfa" : "#ffffff"}
                          stroke={emphasized ? "#0f766e" : "#cbd5e1"}
                          strokeWidth={emphasized ? 1.5 : 1}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={10}
                          fontWeight={emphasized ? 600 : 500}
                          fill={emphasized ? "#115e59" : "#334155"}
                        >
                          {edgeLabelText}
                        </text>
                      </g>
                    </g>
                  );
                })}

                {visibleNodes.map((node) => {
                  const pos = positions[node.id] ?? {
                    x: VIEWBOX_WIDTH / 2,
                    y: VIEWBOX_HEIGHT / 2,
                  };
                  const style = NODE_STYLES[node.node_type];
                  const isSelected =
                    selection?.kind === "node" && selection.id === node.id;
                  const isEndpointOfSelectedEdge =
                    selection?.kind === "edge" &&
                    (selectedEdge?.from_node_id === node.id ||
                      selectedEdge?.to_node_id === node.id);
                  const isPrimary = primaryNodeIds.has(node.id);
                  const typeTag = codeLabel(node.node_type);

                  return (
                    <g
                      key={node.id}
                      data-kg-interactive="true"
                      data-testid={`kg-node-${node.id}`}
                      data-node-type={node.node_type}
                      data-x={pos.x}
                      data-y={pos.y}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      opacity={isPrimary ? 1 : 0.65}
                      role="button"
                      tabIndex={0}
                      aria-label={`${typeTag}: ${node.label}`}
                      className="cursor-grab active:cursor-grabbing focus:outline-none"
                      onPointerDown={(event) => handleNodePointerDown(event, node.id)}
                      onKeyDown={(event) =>
                        handleKeySelect(event, { kind: "node", id: node.id })
                      }
                    >
                      {isSelected || isEndpointOfSelectedEdge ? (
                        <rect
                          x={-NODE_WIDTH / 2 - 4}
                          y={-NODE_HEIGHT / 2 - 4}
                          width={NODE_WIDTH + 8}
                          height={NODE_HEIGHT + 8}
                          rx={14}
                          fill="none"
                          stroke="#0f766e"
                          strokeWidth={2.5}
                          strokeDasharray={isSelected ? undefined : "4 3"}
                        />
                      ) : null}
                      <rect
                        x={-NODE_WIDTH / 2}
                        y={-NODE_HEIGHT / 2}
                        width={NODE_WIDTH}
                        height={NODE_HEIGHT}
                        rx={10}
                        fill={style.fill}
                        stroke={style.stroke}
                        strokeWidth={isSelected ? 2.5 : 1.75}
                      />
                      <text
                        x={0}
                        y={-9}
                        textAnchor="middle"
                        fontSize={9.5}
                        fontWeight={600}
                        fill={style.text}
                        opacity={0.85}
                      >
                        {truncateLabel(typeTag, 24)}
                      </text>
                      <text
                        x={0}
                        y={10}
                        textAnchor="middle"
                        fontSize={11.5}
                        fontWeight={600}
                        fill={style.text}
                      >
                        {truncateLabel(node.label, 22)}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="knowledge-graph-inspector">
        <CardHeader>
          <CardTitle className="text-base">
            {selectedNode
              ? "Node details & provenance"
              : selectedEdge
                ? "Relationship details & provenance"
                : "Selection inspector"}
          </CardTitle>
          <CardDescription>
            {selectedNode
              ? "Source-backed artifact metadata and connected relationships."
              : selectedEdge
                ? "Directed edge provenance and linked endpoints."
                : "Select any node or arrow on the graph to inspect its source quote, limitation note, and record links."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {selectedNode ? (
            <NodeInspectorContent
              node={selectedNode}
              matterId={matterId}
              connectedEdges={connectedEdgesForSelectedNode}
              nodesById={nodesById}
              onSelectNode={(id) => setSelection({ kind: "node", id })}
              onSelectEdge={(id) => setSelection({ kind: "edge", id })}
            />
          ) : selectedEdge ? (
            <EdgeInspectorContent
              edge={selectedEdge}
              matterId={matterId}
              fromNode={nodesById.get(selectedEdge.from_node_id) ?? null}
              toNode={nodesById.get(selectedEdge.to_node_id) ?? null}
              onSelectNode={(id) => setSelection({ kind: "node", id })}
            />
          ) : (
            <div className="space-y-3 text-xs text-[var(--color-mute)]">
              <p className="rounded-md border border-dashed border-[var(--color-line)] bg-[var(--color-bg)] p-3 leading-relaxed">
                Click any node card or relationship label in the interactive
                graph to inspect its source type, source quote, limitation note,
                and direct record link.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-md bg-[var(--color-bg)] p-2.5">
                  <div className="text-xs font-semibold text-[var(--color-mute)]">
                    Visible nodes
                  </div>
                  <div className="mt-1 tabular-nums text-sm font-semibold text-[var(--color-ink)]">
                    {visibleNodes.length}
                  </div>
                </div>
                <div className="rounded-md bg-[var(--color-bg)] p-2.5">
                  <div className="text-xs font-semibold text-[var(--color-mute)]">
                    Visible edges
                  </div>
                  <div className="mt-1 tabular-nums text-sm font-semibold text-[var(--color-ink)]">
                    {visibleEdges.length}
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function NodeInspectorContent({
  node,
  matterId,
  connectedEdges,
  nodesById,
  onSelectNode,
  onSelectEdge,
}: {
  node: LegalKnowledgeGraphNode;
  matterId: string;
  connectedEdges: LegalKnowledgeGraphEdge[];
  nodesById: Map<string, LegalKnowledgeGraphNode>;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
}) {
  const href = knowledgeGraphSourceHref(
    node.source_type,
    node.source_id,
    matterId,
    node.label,
  );
  return (
    <div className="space-y-3 text-xs" data-testid="knowledge-graph-inspector-node">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">{codeLabel(node.node_type)}</Badge>
        {node.confidence_label ? (
          <Badge tone="neutral">Confidence: {codeLabel(node.confidence_label)}</Badge>
        ) : null}
        {node.review_status ? (
          <Badge tone="neutral">{codeLabel(node.review_status)}</Badge>
        ) : null}
      </div>

      <div>
        <h3 className="text-sm font-semibold text-[var(--color-ink)]">{node.label}</h3>
        {node.description ? (
          <p className="mt-1 leading-relaxed text-[var(--color-ink-2)]">
            {node.description}
          </p>
        ) : null}
      </div>

      <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-3 space-y-1.5">
        <div className="text-xs font-semibold text-[var(--color-mute)]">
          Source provenance
        </div>
        <div className="font-medium text-[var(--color-ink)]">
          {codeLabel(node.source_type)}
        </div>
        <div className="break-all tabular-nums text-xs text-[var(--color-mute)]">
          {node.source_id}
        </div>
        {href ? (
          <Link
            href={href}
            className="mt-1 inline-flex items-center gap-1 font-medium text-[var(--color-brand-700)] hover:underline"
            data-testid={`knowledge-graph-inspector-source-link-${node.id}`}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden />
            Open source record
          </Link>
        ) : null}
      </div>

      {node.source_quote ? (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[var(--color-mute)]">
            Source quote
          </div>
          <blockquote className="rounded-md border-l border-[var(--color-line)] bg-white px-3 py-2 italic leading-relaxed text-[var(--color-ink-2)]">
            {node.source_quote}
          </blockquote>
        </div>
      ) : null}

      <div className="space-y-1">
        <div className="text-xs font-semibold text-[var(--color-mute)]">
          Limitation note
        </div>
        <p className="rounded-md bg-[var(--color-bg)] px-3 py-2 leading-relaxed text-[var(--color-mute)]">
          {node.limitation_note}
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-semibold text-[var(--color-mute)]">
          Connected relationships ({connectedEdges.length})
        </div>
        {connectedEdges.length === 0 ? (
          <p className="text-[var(--color-mute)]">No connected relationships.</p>
        ) : (
          <ul className="max-h-48 space-y-1.5 overflow-y-auto overscroll-contain scrollbar-none">
            {connectedEdges.map((edge) => {
              const isOutgoing = edge.from_node_id === node.id;
              const otherId = isOutgoing ? edge.to_node_id : edge.from_node_id;
              const otherNode = nodesById.get(otherId);
              return (
                <li
                  key={edge.id}
                  className="rounded-md border border-[var(--color-line)] bg-white p-2"
                >
                  <button
                    type="button"
                    onClick={() => onSelectEdge(edge.id)}
                    className="flex w-full items-center gap-1.5 text-left font-medium text-[var(--color-ink)] hover:text-[var(--color-brand-700)]"
                  >
                    <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
                    <span>{edge.label || codeLabel(edge.edge_type)}</span>
                  </button>
                  {otherNode ? (
                    <button
                      type="button"
                      onClick={() => onSelectNode(otherNode.id)}
                      className="mt-1 block text-left text-xs text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:underline"
                    >
                      {isOutgoing ? "→ " : "← "}
                      {otherNode.label} ({codeLabel(otherNode.node_type)})
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function EdgeInspectorContent({
  edge,
  matterId,
  fromNode,
  toNode,
  onSelectNode,
}: {
  edge: LegalKnowledgeGraphEdge;
  matterId: string;
  fromNode: LegalKnowledgeGraphNode | null;
  toNode: LegalKnowledgeGraphNode | null;
  onSelectNode: (id: string) => void;
}) {
  const href = knowledgeGraphSourceHref(
    edge.source_type,
    edge.source_id,
    matterId,
    edge.label,
  );
  return (
    <div className="space-y-3 text-xs" data-testid="knowledge-graph-inspector-edge">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">
          <GitBranch className="h-3.5 w-3.5" aria-hidden />
          {codeLabel(edge.edge_type)}
        </Badge>
        {edge.confidence_label ? (
          <Badge tone="neutral">Confidence: {codeLabel(edge.confidence_label)}</Badge>
        ) : null}
      </div>

      <h3 className="text-sm font-semibold text-[var(--color-ink)]">{edge.label}</h3>

      <div className="space-y-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
        <div className="text-xs font-semibold text-[var(--color-mute)]">
          Connected nodes
        </div>
        <div className="flex flex-col gap-1">
          {fromNode ? (
            <button
              type="button"
              onClick={() => onSelectNode(fromNode.id)}
              className="text-left font-medium text-[var(--color-brand-700)] hover:underline"
            >
              From: {fromNode.label} ({codeLabel(fromNode.node_type)})
            </button>
          ) : (
            <span className="text-[var(--color-mute)]">From: {edge.from_node_id}</span>
          )}
          {toNode ? (
            <button
              type="button"
              onClick={() => onSelectNode(toNode.id)}
              className="text-left font-medium text-[var(--color-brand-700)] hover:underline"
            >
              To: {toNode.label} ({codeLabel(toNode.node_type)})
            </button>
          ) : (
            <span className="text-[var(--color-mute)]">To: {edge.to_node_id}</span>
          )}
        </div>
      </div>

      <div className="space-y-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
        <div className="text-xs font-semibold text-[var(--color-mute)]">
          Source provenance
        </div>
        <div className="font-medium text-[var(--color-ink)]">
          {codeLabel(edge.source_type)}
        </div>
        <div className="break-all tabular-nums text-xs text-[var(--color-mute)]">
          {edge.source_id}
        </div>
        {href ? (
          <Link
            href={href}
            className="mt-1 inline-flex items-center gap-1 font-medium text-[var(--color-brand-700)] hover:underline"
            data-testid={`knowledge-graph-inspector-edge-source-link-${edge.id}`}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden />
            Open source record
          </Link>
        ) : null}
      </div>

      {edge.source_quote ? (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[var(--color-mute)]">
            Source quote
          </div>
          <blockquote className="rounded-md border-l border-[var(--color-line)] bg-white px-3 py-2 italic leading-relaxed text-[var(--color-ink-2)]">
            {edge.source_quote}
          </blockquote>
        </div>
      ) : null}

      <div className="space-y-1">
        <div className="text-xs font-semibold text-[var(--color-mute)]">
          Limitation note
        </div>
        <p className="rounded-md bg-[var(--color-bg)] px-3 py-2 leading-relaxed text-[var(--color-mute)]">
          {edge.limitation_note}
        </p>
      </div>
    </div>
  );
}
