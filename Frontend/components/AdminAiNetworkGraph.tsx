import { useMemo, useState } from 'react';
import { Activity, Cpu, Sparkles, Users } from 'lucide-react';
import type { AITool } from '@/lib/supabase';
import {
  buildAiNetworkTopology,
  type AdminAnalyticsSummary,
  type AiNetworkNode,
} from '@/lib/adminAnalytics';
import { translateTool } from '@/lib/i18nCatalog';

interface AdminAiNetworkGraphProps {
  analytics: AdminAnalyticsSummary;
  tools: AITool[];
  lang: 'en' | 'km';
}

export default function AdminAiNetworkGraph({
  analytics,
  tools,
  lang,
}: AdminAiNetworkGraphProps) {
  const isKm = lang === 'km';

  const topology = useMemo(
    () => buildAiNetworkTopology(analytics, tools, { maxTools: 6 }),
    [analytics, tools]
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string>('core-hub');

  const nodeMap = useMemo(() => {
    const map = new Map<string, AiNetworkNode>();
    for (const node of topology.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [topology.nodes]);

  const activeNode = nodeMap.get(selectedNodeId) ?? nodeMap.get('core-hub') ?? topology.nodes[0];

  const resolveNodeTitle = (node: AiNetworkNode): string => {
    if (node.id === 'users-free') return isKm ? 'សិស្សគម្រោង Free' : 'Free Students';
    if (node.id === 'users-pro') return isKm ? 'គម្រោង Pro និងគ្រូ' : 'Pro & Teachers';
    if (node.id === 'core-hub') return isKm ? 'មជ្ឈមណ្ឌល EDU AI Core' : 'EDU AI Core Hub';
    const matched = tools.find((tl) => tl.slug === node.sublabel);
    return matched ? translateTool(matched, lang).name : node.label;
  };

  return (
    <div
      data-testid="admin-ai-network-graph"
      className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 p-5 sm:p-6 shadow-xs overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-600 dark:text-sky-400">
            <Cpu className="w-3.5 h-3.5" />
            {isKm ? 'បណ្ដាញ AI និងលំហូរទិន្នន័យបន្តផ្ទាល់' : 'Live AI Network & Reach Flow'}
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
            {isKm
              ? 'ក្រាហ្វវិភាគលំហូរអ្នកប្រើប្រាស់ទៅកាន់ឧបករណ៍ AI (រួមទាំង 4x6 Studio)'
              : 'Interactive AI Routing & Reach Topology'}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            {isKm ? `ថ្ងៃនេះ ${analytics.usageToday} ដង` : `${analytics.usageToday} runs today`}
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200/80 dark:border-sky-800/60 text-sky-700 dark:text-sky-300 font-semibold">
            <Activity className="w-3.5 h-3.5 text-brand-600 dark:text-sky-400" />
            {isKm ? `សរុប ${analytics.totalUsage} ដង` : `${analytics.totalUsage} total runs`}
          </span>
        </div>
      </div>

      {/* Interactive SVG Topology Canvas */}
      <div className="relative rounded-xl bg-gradient-to-br from-slate-50 via-sky-50/45 to-indigo-50/40 dark:from-slate-950 dark:via-slate-900/90 dark:to-indigo-950/35 border border-slate-200/80 dark:border-slate-800/90 p-2 sm:p-3">
        <svg
          viewBox="0 0 740 390"
          className="w-full h-auto min-h-[240px] select-none"
          role="img"
          aria-label={isKm ? 'ក្រាហ្វបណ្ដាញ AI' : 'AI Network Topology Graph'}
        >
          <defs>
            <linearGradient id="eduFlowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.88" />
              <stop offset="50%" stopColor="#0ea5e9" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.9" />
            </linearGradient>
            <linearGradient id="eduCoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1d4ed8" />
              <stop offset="55%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#4f46e5" />
            </linearGradient>
            <filter id="eduGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>
          </defs>

          {/* Subtle background grid */}
          <g className="stroke-slate-300/45 dark:stroke-slate-700/30" strokeWidth="1">
            {[95, 190, 285].map((y) => (
              <line key={`h-${y}`} x1="16" y1={y} x2="724" y2={y} strokeDasharray="3 4" />
            ))}
            {[185, 348, 512].map((x) => (
              <line key={`v-${x}`} x1={x} y1="14" x2={x} y2="376" strokeDasharray="3 4" />
            ))}
          </g>

          {/* Edges + Animated Data Pulses */}
          {topology.edges.map((edge, idx) => {
            const fromNode = nodeMap.get(edge.from);
            const toNode = nodeMap.get(edge.to);
            if (!fromNode || !toNode) return null;

            const startX = fromNode.group === 'users' ? fromNode.x + 76 : fromNode.x + 74;
            const endX = toNode.group === 'core' ? toNode.x - 74 : toNode.x - 94;
            const midX = (startX + endX) / 2;
            const pathD = `M ${startX} ${fromNode.y} C ${midX} ${fromNode.y}, ${midX} ${toNode.y}, ${endX} ${toNode.y}`;
            const isRelated =
              activeNode?.id === edge.from ||
              activeNode?.id === edge.to ||
              activeNode?.id === 'core-hub';
            const strokeW = 1.8 + edge.weight * 3.2;

            return (
              <g key={edge.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke="url(#eduFlowGrad)"
                  strokeWidth={strokeW}
                  strokeOpacity={isRelated ? 0.78 : 0.24}
                  strokeLinecap="round"
                />
                <circle
                  r={edge.weight > 0.6 ? 4 : 3}
                  fill={edge.from === 'users-pro' ? '#f59e0b' : '#0ea5e9'}
                  opacity={isRelated ? 0.95 : 0.35}
                  filter="url(#eduGlow)"
                >
                  <animateMotion
                    dur={`${2.6 + (idx % 3) * 0.65}s`}
                    repeatCount="indefinite"
                    path={pathD}
                  />
                </circle>
              </g>
            );
          })}

          {/* Interactive Nodes */}
          {topology.nodes.map((node, nodeIdx) => {
            const isSelected = activeNode?.id === node.id;
            const title = resolveNodeTitle(node);
            const shortTitle = title.length > 22 ? `${title.slice(0, 20)}…` : title;

            if (node.group === 'core') {
              return (
                <g
                  key={node.id}
                  data-testid={`network-node-${node.id}`}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => setSelectedNodeId(node.id)}
                  onMouseEnter={() => setSelectedNodeId(node.id)}
                  onFocus={() => setSelectedNodeId(node.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={title}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedNodeId(node.id);
                    }
                  }}
                  className="cursor-pointer focus:outline-none"
                >
                  <rect
                    x={-74}
                    y={-34}
                    width={148}
                    height={68}
                    rx={16}
                    fill="url(#eduCoreGrad)"
                    stroke={isSelected ? '#38bdf8' : 'rgba(255,255,255,0.45)'}
                    strokeWidth={isSelected ? 2.5 : 1.4}
                    filter="url(#eduGlow)"
                  />
                  <text
                    x={0}
                    y={-5}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="12"
                    fontWeight="800"
                  >
                    EDU AI Core
                  </text>
                  <text
                    x={0}
                    y={14}
                    textAnchor="middle"
                    fill="#e0f2fe"
                    fontSize="11"
                    fontWeight="600"
                  >
                    {analytics.totalUsage} {isKm ? 'ដង' : 'runs'}
                  </text>
                </g>
              );
            }

            const boxW = node.group === 'users' ? 152 : 204;
            const boxH = 48;
            const toolPalette = ['#0ea5e9', '#6366f1', '#10b981', '#06b6d4', '#8b5cf6', '#f59e0b'];
            const nodeColor =
              node.id === 'users-pro'
                ? '#f59e0b'
                : node.id === 'users-free'
                  ? '#10b981'
                  : toolPalette[nodeIdx % toolPalette.length];

            return (
              <g
                key={node.id}
                data-testid={`network-node-${node.id}`}
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() => setSelectedNodeId(node.id)}
                onMouseEnter={() => setSelectedNodeId(node.id)}
                onFocus={() => setSelectedNodeId(node.id)}
                role="button"
                tabIndex={0}
                aria-label={`${title} (${node.count})`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNodeId(node.id);
                  }
                }}
                className="cursor-pointer focus:outline-none"
              >
                <rect
                  x={-boxW / 2}
                  y={-boxH / 2}
                  width={boxW}
                  height={boxH}
                  rx={13}
                  className={
                    isSelected
                      ? 'fill-sky-50 dark:fill-slate-800'
                      : 'fill-white dark:fill-slate-900'
                  }
                  stroke={isSelected ? '#0284c7' : node.isHot ? nodeColor : 'rgba(148,163,184,0.45)'}
                  strokeWidth={isSelected ? 2.2 : 1.25}
                />
                <circle
                  cx={-boxW / 2 + 16}
                  cy={0}
                  r={4.5}
                  fill={nodeColor}
                />
                <text
                  x={-boxW / 2 + 28}
                  y={-4}
                  className="fill-slate-900 dark:fill-slate-50"
                  fontSize="11.5"
                  fontWeight="700"
                >
                  {shortTitle}
                </text>
                <text
                  x={-boxW / 2 + 28}
                  y={14}
                  className="fill-slate-500 dark:fill-slate-400"
                  fontSize="10.5"
                  fontWeight="600"
                >
                  {node.group === 'users'
                    ? isKm
                      ? `${node.count} គណនី`
                      : `${node.count} ${node.count === 1 ? 'account' : 'accounts'}`
                    : isKm
                      ? `${node.count} ដងប្រើប្រាស់`
                      : `${node.count} AI ${node.count === 1 ? 'run' : 'runs'}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Node Inspector Strip */}
      {activeNode && (
        <div
          data-testid="admin-network-selected"
          className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700/80 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2.5">
            {activeNode.group === 'users' ? (
              <Users className="w-4 h-4 text-amber-500 shrink-0" />
            ) : (
              <Sparkles className="w-4 h-4 text-sky-500 shrink-0" />
            )}
            <span className="font-bold text-slate-900 dark:text-white">{resolveNodeTitle(activeNode)}</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300 tabular-nums">
              {activeNode.group === 'users'
                ? isKm
                  ? `គណនីសកម្ម ${activeNode.count}`
                  : `${activeNode.count} registered ${activeNode.count === 1 ? 'account' : 'accounts'}`
                : isKm
                  ? `ចំនួនប្រើប្រាស់ ${activeNode.count} ដង`
                  : `${activeNode.count} logged ${activeNode.count === 1 ? 'run' : 'runs'}`}
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {isKm
              ? 'ចុចលើ Node ណាមួយដើម្បីមើលព័ត៌មានលំអិត'
              : 'Hover or click any node to inspect live traffic flow'}
          </span>
        </div>
      )}
    </div>
  );
}
