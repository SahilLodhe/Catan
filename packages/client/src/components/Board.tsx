import { useMemo, useState } from 'react';
import { type Action, type EdgeId, type HexId, type PlayerId, type PublicGameView, RESOURCES, type VertexId, tokenPips, vertexPips, vertexYield } from '@hex/shared';
import type { Board as BoardT } from '@hex/shared';
import { S, buildLayout, type Pt } from '../lib/geometry';
import { RES, TERRAIN_FILL, TERRAIN_LABEL, cx, playerColor } from '../lib/theme';

export type Armed = 'road' | 'settlement' | 'city' | null;

type Hover = { kind: 'vertex'; id: VertexId } | { kind: 'edge'; id: EdgeId } | { kind: 'hex'; id: HexId } | null;
export type BoardSpot = Exclude<Hover, null> | { kind: 'port'; id: EdgeId };
type VertexTarget = { kind: 'settlement' | 'city'; action: Action };

interface Props {
  board: BoardT;
  view: PublicGameView;
  me: PlayerId;
  moves: Action[];
  armed: Armed;
  onAct: (a: Action) => void;
  /** Ring a spot in red: used by the post-game audit to show where a flagged move was made. */
  mark?: { kind: 'vertex' | 'edge' | 'hex'; id: string } | null;
  /** Spotlight a board location during a guided tutorial. */
  spotlight?: BoardSpot | null;
  /** Makes otherwise-invalid board locations explainable in a guided tutorial. */
  onAttempt?: (spot: BoardSpot) => void;
  /** Show the terrain key under the board (default true). */
  legend?: boolean;
}

const seatOf = (view: PublicGameView, id: PlayerId): number => view.players.findIndex((p) => p.id === id);

function Piece({ at, type, color, ghost }: { at: Pt; type: 'settlement' | 'city'; color: string; ghost?: boolean }) {
  const s = S * 0.24;
  const d =
    type === 'settlement'
      ? `M ${-s} ${s * 0.9} L ${s} ${s * 0.9} L ${s} ${-s * 0.1} L 0 ${-s * 1.15} L ${-s} ${-s * 0.1} Z`
      : `M ${-s * 1.35} ${s * 0.9} L ${s * 1.35} ${s * 0.9} L ${s * 1.35} ${-s * 0.15} L ${s * 0.25} ${-s * 0.15} L ${s * 0.25} ${-s * 0.75} L ${-s * 0.5} ${-s * 1.3} L ${-s * 1.35} ${-s * 0.75} Z`;
  return (
    <path
      transform={`translate(${at.x} ${at.y})`}
      d={d}
      fill={color}
      fillOpacity={ghost ? 0.6 : 1}
      stroke={ghost ? '#fff' : '#111'}
      strokeWidth={ghost ? 1.5 : 1.4}
      strokeDasharray={ghost ? '3 2' : undefined}
      pointerEvents="none"
    />
  );
}

function Robber({ at, ghost }: { at: Pt; ghost?: boolean }) {
  return (
    <g transform={`translate(${at.x} ${at.y})`} opacity={ghost ? 0.6 : 1} pointerEvents="none">
      <circle cy={-S * 0.2} r={S * 0.13} fill="#17171a" stroke="#fff" strokeWidth={1.2} />
      <path d={`M ${-S * 0.17} ${S * 0.2} Q 0 ${-S * 0.12} ${S * 0.17} ${S * 0.2} Z`} fill="#17171a" stroke="#fff" strokeWidth={1.2} />
    </g>
  );
}

/** Where the robber stands on a hex: off to the side so the number token stays readable. */
const robberAt = (c: Pt): Pt => ({ x: c.x - S * 0.46, y: c.y + S * 0.22 });

export function Board({ board, view, me, moves, armed, onAct, mark = null, spotlight = null, onAttempt, legend = true }: Props) {
  const layout = useMemo(() => buildLayout(board), [board]);
  const [hover, setHover] = useState<Hover>(null);
  const myColor = playerColor(seatOf(view, me));

  const { vTargets, eTargets, hTargets } = useMemo(() => {
    const vTargets = new Map<VertexId, VertexTarget>();
    const eTargets = new Map<EdgeId, Action>();
    const hTargets = new Map<HexId, Action>();
    for (const m of moves) {
      if ((m.type === 'PLACE_SETTLEMENT' || m.type === 'BUILD_SETTLEMENT') && (armed === null || armed === 'settlement' || m.type === 'PLACE_SETTLEMENT')) {
        vTargets.set(m.vertex, { kind: 'settlement', action: m });
      } else if (m.type === 'BUILD_CITY' && (armed === null || armed === 'city')) {
        vTargets.set(m.vertex, { kind: 'city', action: m });
      } else if ((m.type === 'PLACE_ROAD' || m.type === 'BUILD_ROAD') && (armed === null || armed === 'road' || m.type === 'PLACE_ROAD')) {
        eTargets.set(m.edge, m);
      } else if (m.type === 'MOVE_ROBBER') hTargets.set(m.hex, m);
    }
    return { vTargets, eTargets, hTargets };
  }, [moves, armed]);

  const owner = (id: PlayerId): string => playerColor(seatOf(view, id));
  const robbing = hTargets.size > 0;

  const caption = (): string => {
    if (!hover) return robbing ? 'Click a highlighted hex to move the robber.' : 'Hover a highlighted spot to preview a placement.';
    if (hover.kind === 'vertex') {
      const y = vertexYield(board, hover.id);
      const parts = RESOURCES.filter((r) => y[r] > 0).map((r) => `${RES[r].label} ${y[r]}`);
      const port = board.vertices[hover.id].port;
      const t = vCaption(vTargets.get(hover.id));
      return `${t}${vertexPips(board, hover.id)} pips${parts.length ? ` (${parts.join(', ')})` : ''}${port ? ` · ${port === 'generic' ? '3:1 port' : `2:1 ${RES[port].label} port`}` : ''}`;
    }
    if (hover.kind === 'edge') return 'Place a road here';
    const h = board.hexById[hover.id];
    return `Move the robber to ${TERRAIN_LABEL[h.terrain]}${h.token ? ` (${h.token}, ${tokenPips(h.token)} pips)` : ''}`;
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <svg viewBox={layout.viewBox} className="min-h-0 flex-1" role="img" aria-label="Game board" onPointerLeave={() => setHover(null)}>
        <defs>
          <radialGradient id="sea" cx="50%" cy="50%" r="75%">
            <stop offset="0%" stopColor="#245f80" />
            <stop offset="100%" stopColor="#173a52" />
          </radialGradient>
        </defs>
        <rect x={-5000} y={-5000} width={10000} height={10000} fill="url(#sea)" />

        {layout.hexes.map(({ hex, points, c }) => (
          <g key={hex.id}>
            <polygon points={points} fill={TERRAIN_FILL[hex.terrain]} stroke="#0f2433" strokeWidth={2.2} strokeLinejoin="round" />
            {hex.terrain !== 'desert' && (
              <g pointerEvents="none">
                <text x={c.x} y={c.y - S * 0.58} textAnchor="middle" dominantBaseline="central" fontSize={S * 0.38}>
                  {RES[hex.terrain].emoji}
                </text>
                <text x={c.x} y={c.y + S * 0.66} textAnchor="middle" dominantBaseline="central" fontSize={S * 0.215} fontWeight={800} letterSpacing={0.4} fill="#fff" stroke="#0f2433" strokeWidth={2.6} paintOrder="stroke" strokeLinejoin="round">
                  {RES[hex.terrain].label.toUpperCase()}
                </text>
              </g>
            )}
            {hex.token !== null && (
              <g pointerEvents="none">
                <circle cx={c.x} cy={c.y} r={S * 0.33} fill="#f3e9cf" stroke="#0f2433" strokeWidth={1} />
                <text x={c.x} y={c.y + 1} textAnchor="middle" dominantBaseline="central" fontSize={S * 0.36} fontWeight={700} fill={hex.token === 6 || hex.token === 8 ? '#c0281f' : '#2a2a2a'}>
                  {hex.token}
                </text>
                {Array.from({ length: tokenPips(hex.token) }, (_, i) => (
                  <circle key={i} cx={c.x + (i - (tokenPips(hex.token) - 1) / 2) * 4.2} cy={c.y + S * 0.23} r={1.4} fill={hex.token === 6 || hex.token === 8 ? '#c0281f' : '#2a2a2a'} />
                ))}
              </g>
            )}
            {hex.terrain === 'desert' && (
              <g pointerEvents="none">
                <text x={c.x} y={c.y - S * 0.1} textAnchor="middle" dominantBaseline="central" fontSize={S * 0.5}>
                  🏜️
                </text>
                <text x={c.x} y={c.y + S * 0.66} textAnchor="middle" dominantBaseline="central" fontSize={S * 0.215} fontWeight={800} letterSpacing={0.4} fill="#fff" stroke="#0f2433" strokeWidth={2.6} paintOrder="stroke" strokeLinejoin="round">
                  DESERT
                </text>
              </g>
            )}
          </g>
        ))}

        {layout.ports.map((p) => {
          const res = p.type === 'generic' ? null : p.type; // null = 3:1 any-resource port
          const focused = spotlight?.kind === 'port' && spotlight.id === p.id;
          return (
            <g key={p.id} pointerEvents="none" data-tutorial-target={focused ? `port:${p.id}` : undefined}>
              <title>{res ? `2:1 ${RES[res].label} port` : '3:1 port: trade any 3 identical resources for 1'}</title>
              {focused && <circle cx={p.badge.x} cy={p.badge.y} r={S * 0.55} fill="rgba(255,255,255,0.2)" stroke="#fff" strokeWidth={3} className="transition-all duration-700" />}
              <line x1={p.a.x} y1={p.a.y} x2={p.badge.x} y2={p.badge.y} stroke="#d7c38a" strokeWidth={2} strokeLinecap="round" />
              <line x1={p.b.x} y1={p.b.y} x2={p.badge.x} y2={p.badge.y} stroke="#d7c38a" strokeWidth={2} strokeLinecap="round" />
              <circle cx={p.badge.x} cy={p.badge.y} r={S * 0.38} fill="#1b2a36" stroke={res ? RES[res].color : '#d7c38a'} strokeWidth={2.4} />
              {focused && p.vertices.map((vertex) => view.buildings[vertex]?.owner === me && (
                <circle key={vertex} cx={layout.vertex[vertex].x} cy={layout.vertex[vertex].y} r={S * 0.45} fill="rgba(255,255,255,0.16)" stroke="#fff" strokeWidth={3} data-tutorial-port-house={vertex} className="transition-all duration-700" />
              ))}
              <text x={p.badge.x} y={p.badge.y - (res ? 3 : 0)} textAnchor="middle" dominantBaseline="central" fontSize={S * 0.27} fontWeight={700} fill="#f3e9cf">
                {res ? '2:1' : '3:1'}
              </text>
              {res && (
                <text x={p.badge.x} y={p.badge.y + S * 0.15} textAnchor="middle" dominantBaseline="central" fontSize={S * 0.25}>
                  {RES[res].emoji}
                </text>
              )}
            </g>
          );
        })}

        {Object.entries(view.roads).map(([e, pid]) => {
          const [a, b] = layout.edge[e];
          return (
            <g key={e} pointerEvents="none">
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#111" strokeWidth={8} strokeLinecap="round" />
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={owner(pid)} strokeWidth={5} strokeLinecap="round" />
            </g>
          );
        })}

        {/* Legal road spots (below buildings so endpoints stay clickable). */}
        {[...eTargets.entries()].map(([e, action]) => {
          const [a, b] = layout.edge[e];
          const hot = hover?.kind === 'edge' && hover.id === e;
          const focused = spotlight?.kind === 'edge' && spotlight.id === e;
          return (
            <g key={e} {...((onAttempt || spotlight) ? { 'data-tutorial-target': `edge:${e}` } : {})}>
              {hot ? (
                <>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#111" strokeWidth={8} strokeLinecap="round" opacity={0.6} pointerEvents="none" />
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={myColor} strokeWidth={5} strokeLinecap="round" opacity={0.75} pointerEvents="none" />
                </>
              ) : focused ? (
                <>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#fff" strokeWidth={13} strokeLinecap="round" opacity={0.3} pointerEvents="none" />
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#fff" strokeWidth={7} strokeLinecap="round" pointerEvents="none" />
                </>
              ) : (
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#fff" strokeWidth={4} strokeLinecap="round" strokeDasharray="2 7" className="target-pulse" pointerEvents="none" />
              )}
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="transparent"
                strokeWidth={18}
                strokeLinecap="round"
                role="button"
                tabIndex={0}
                aria-label="Build a road here"
                {...((onAttempt || spotlight) ? { 'data-tutorial-target': `edge:${e}` } : {})}
                className="cursor-pointer"
                onPointerEnter={() => setHover({ kind: 'edge', id: e })}
                onFocus={() => setHover({ kind: 'edge', id: e })}
                onClick={() => onAct(action)}
                onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && onAct(action)}
              />
            </g>
          );
        })}

        {onAttempt && Object.entries(layout.edge).filter(([id]) => !eTargets.has(id)).map(([id, [a, b]]) => (
          <line
            key={`attempt-${id}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="transparent"
            strokeWidth={18}
            strokeLinecap="round"
            role="button"
            tabIndex={0}
            aria-label="Try this road location"
            data-tutorial-target={`edge:${id}`}
            className="cursor-pointer"
            onClick={() => onAttempt({ kind: 'edge', id })}
            onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && onAttempt({ kind: 'edge', id })}
          />
        ))}

        {Object.entries(view.buildings).map(([v, b]) => (
          <Piece key={v} at={layout.vertex[v]} type={b.type} color={owner(b.owner)} />
        ))}

        {layout.hexes.map(({ hex, c }) => hex.id === view.robberHex && <Robber key="robber" at={robberAt(c)} />)}

        {/* Vertices: legal ones are actionable; every vertex shows its pips on hover. */}
        {!robbing &&
          Object.keys(layout.vertex).map((v) => {
            const p = layout.vertex[v];
            const t = vTargets.get(v);
            const hot = hover?.kind === 'vertex' && hover.id === v;
            const focused = spotlight?.kind === 'vertex' && spotlight.id === v;
            return (
              <g key={v} {...((onAttempt || spotlight) ? { 'data-tutorial-target': `vertex:${v}` } : {})}>
                {t && !hot && <circle cx={p.x} cy={p.y} r={S * 0.2} fill="none" stroke="#fff" strokeWidth={2.4} strokeDasharray="3 3" className="target-pulse" pointerEvents="none" />}
                {focused && <circle cx={p.x} cy={p.y} r={S * 0.42} fill="rgba(255,255,255,0.12)" stroke="#fff" strokeWidth={3} pointerEvents="none" />}
                {t && hot && <Piece at={p} type={t.kind} color={myColor} ghost />}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={S * 0.27}
                  fill="transparent"
                  className={t ? 'cursor-pointer' : undefined}
                  {...(t || onAttempt ? { role: 'button', tabIndex: 0, 'aria-label': t ? `Build a ${t.kind} here` : 'Try this settlement location', 'data-tutorial-target': `vertex:${v}` } : {})}
                  onPointerEnter={() => setHover({ kind: 'vertex', id: v })}
                  onFocus={() => t && setHover({ kind: 'vertex', id: v })}
                  onClick={() => t ? onAct(t.action) : onAttempt?.({ kind: 'vertex', id: v })}
                  onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && (t ? onAct(t.action) : onAttempt?.({ kind: 'vertex', id: v }))}
                />
              </g>
            );
          })}

        {/* Robber destinations. */}
        {layout.hexes.map(({ hex, points, c }) => {
          const action = hTargets.get(hex.id);
          const canAttempt = Boolean(onAttempt && spotlight?.kind === 'hex');
          if (!action && !canAttempt) return null;
          const hot = hover?.kind === 'hex' && hover.id === hex.id;
          const focused = spotlight?.kind === 'hex' && spotlight.id === hex.id;
          const current = hex.id === view.robberHex;
          return (
            <g key={hex.id} {...((onAttempt || spotlight) ? { 'data-tutorial-target': `hex:${hex.id}` } : {})}>
              <polygon
                points={points}
                fill={focused ? 'rgba(255,255,255,0.32)' : hot ? 'rgba(255,255,255,0.28)' : action ? 'rgba(255,255,255,0.08)' : 'transparent'}
                stroke={focused ? '#fff' : action ? '#fff' : 'transparent'}
                strokeWidth={focused ? 4 : hot ? 3 : 2}
                strokeDasharray={hot || focused ? undefined : '5 4'}
                className={cx((action || canAttempt) && !current && 'cursor-pointer', focused && 'transition-all duration-700', action && !hot && !focused && 'target-pulse')}
                {...(action || canAttempt ? { role: 'button', tabIndex: 0, 'aria-label': `Move the robber to the ${TERRAIN_LABEL[hex.terrain]} hex`, 'data-tutorial-target': `hex:${hex.id}` } : {})}
                onPointerEnter={() => setHover({ kind: 'hex', id: hex.id })}
                onFocus={() => setHover({ kind: 'hex', id: hex.id })}
                onClick={() => action ? onAct(action) : canAttempt && onAttempt?.({ kind: 'hex', id: hex.id })}
                onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && (action ? onAct(action) : canAttempt && onAttempt?.({ kind: 'hex', id: hex.id }))}
              />
              {hot && <Robber at={robberAt(c)} ghost />}
            </g>
          );
        })}
        {mark?.kind === 'hex' && layout.hexes.map(({ hex, points }) => hex.id === mark.id && <polygon key="mark" points={points} fill="rgba(220,60,61,0.18)" stroke="#dc3c3d" strokeWidth={4} pointerEvents="none" />)}
        {mark?.kind === 'edge' && layout.edge[mark.id] && (
          <line x1={layout.edge[mark.id][0].x} y1={layout.edge[mark.id][0].y} x2={layout.edge[mark.id][1].x} y2={layout.edge[mark.id][1].y} stroke="#dc3c3d" strokeWidth={11} strokeLinecap="round" strokeDasharray="1 9" pointerEvents="none" />
        )}
        {mark?.kind === 'vertex' && layout.vertex[mark.id] && <circle cx={layout.vertex[mark.id].x} cy={layout.vertex[mark.id].y} r={S * 0.42} fill="rgba(220,60,61,0.2)" stroke="#dc3c3d" strokeWidth={3.5} pointerEvents="none" />}
      </svg>
      {legend && <TerrainLegend />}
      <p className="h-6 shrink-0 truncate px-3 text-center text-xs text-ink2" aria-live="polite">
        {caption()}
      </p>
    </div>
  );
}

/** Colour key for the hexes: what each one produces. */
export function TerrainLegend() {
  const items = [...RESOURCES, 'desert' as const];
  return (
    <ul className="flex shrink-0 flex-wrap justify-center gap-x-3 gap-y-1 px-3 pb-1 text-[11px] text-ink2" aria-label="Terrain key">
      {items.map((t) => (
        <li key={t} className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-sm border border-black/40" style={{ background: TERRAIN_FILL[t] }} aria-hidden />
          <span aria-hidden>{t === 'desert' ? '🏜️' : RES[t].emoji}</span>
          <span>{t === 'desert' ? 'Desert: produces nothing' : `${TERRAIN_LABEL[t]} → ${RES[t].label}`}</span>
        </li>
      ))}
    </ul>
  );
}

function vCaption(t: VertexTarget | undefined): string {
  return t ? `${t.kind === 'city' ? 'Upgrade to a city' : 'Build a settlement'}: ` : '';
}
