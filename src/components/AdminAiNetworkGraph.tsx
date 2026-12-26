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
      className="rounded-2xl border border-indigo-500/25 dark:border-indigo-500/30 bg-gradient-to-br from-[#0f172a] via-[#131c38] to-[#0c1326] text-slate-100 p-5 sm:p-6 shadow-soft overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-300">
            <Cpu className="w-3.5 h-3.5" />
            {isKm ? 'បណ្ដាញ AI និងលំហូរទិន្នន័យបន្តផ្ទាល់' : 'Live AI Network & Reach Flow'}
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-white mt-0.5">
            {isKm
              ? 'ក្រាហ្វវិភាគលំហូរអ្នកប្រើប្រាស់ទៅកាន់ឧបករណ៍ AI (រួមទាំង 4x6 Studio)'
              : 'Interactive AI Routing & Reach Topology'}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-950/70 border border-indigo-400/25 text-indigo-100">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            {isKm ? `ថ្ងៃនេះ ${analytics.usageToday} ដង` : `${analytics.usageToday} runs today`}
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-950/70 border border-indigo-400/25 text-indigo-100">
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            {isKm ? `សរុប ${analytics.totalUsage} ដង` : `${analytics.totalUsage} total runs`}
          </span>
        </div>
      </div>

      {/* Interactive SVG Topology Canvas */}
      <div className="relative rounded-xl bg-slate-950/75 border border-indigo-500/20 p-2 sm:p-3">
        <svg
          viewBox="0 0 740 390"
          className="w-full h-auto min-h-[240px] select-none"
          role="img"
          aria-label={isKm ? 'ក្រាហ្វបណ្ដាញ AI' : 'AI Network Topology Graph'}
        >
          <defs>
            <linearGradient id="eduFlowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.9" />
              <stop offset="50%" stopColor="#6366f1" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#c084fc" stopOpacity="0.92" />
            </linearGradient>
            <linearGradient id="eduFlowWarmGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.9" />
              <stop offset="55%" stopColor="#ec4899" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.92" />
            </linearGradient>
            <linearGradient id="eduCoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#4f46e5" />
              <stop offset="50%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#7c3aed" />
            </linearGradient>
            <filter id="eduGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>
          </defs>

          {/* Subtle background grid */}
          <g stroke="rgba(129,140,248,0.10)" strokeWidth="1">
            {[95, 190, 285].map((y) => (
              <line key={`h-${y}`} x1="16" y1={y} x2="724" y2={y} />
            ))}
            {[185, 348, 512].map((x) => (
              <line key={`v-${x}`} x1={x} y1="14" x2={x} y2="376" />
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
            const strokeW = 1.8 + edge.weight * 3.4;
            const useWarm = edge.from === 'users-pro' || toNode.isHot;

            return (
              <g key={edge.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={useWarm ? 'url(#eduFlowWarmGrad)' : 'url(#eduFlowGrad)'}
                  strokeWidth={strokeW}
                  strokeOpacity={isRelated ? 0.78 : 0.24}
                  strokeLinecap="round"
                />
                <circle
                  r={edge.weight > 0.6 ? 4 : 3}
                  fill={useWarm ? '#fbbf24' : '#22d3ee'}
                  opacity={isRelated ? 0.96 : 0.35}
                  filter="url(#eduGlow)"
                >
                  <animateMotion
                    dur={`${2.5 + (idx % 3) * 0.6}s`}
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
                    stroke={isSelected ? '#22d3ee' : 'rgba(196,181,253,0.45)'}
                    strokeWidth={isSelected ? 2.4 : 1.4}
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
                    fill="#e0e7ff"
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
            const toolAccentColors = ['#38bdf8', '#a855f7', '#ec4899', '#10b981', '#06b6d4', '#f59e0b'];
            const dotColor =
              node.id === 'users-pro'
                ? '#f59e0b'
                : node.id === 'users-free'
                  ? '#10b981'
                  : node.isHot
                    ? '#22d3ee'
                    : toolAccentColors[nodeIdx % toolAccentColors.length];
            const accentStroke =
              node.id === 'users-pro'
                ? 'rgba(245,158,11,0.7)'
                : node.id === 'users-free'
                  ? 'rgba(16,185,129,0.65)'
                  : node.isHot
                    ? '#22d3ee'
                    : 'rgba(129,140,248,0.42)';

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
                  fill={isSelected ? '#1e293b' : '#111936'}
                  stroke={isSelected ? '#22d3ee' : accentStroke}
                  strokeWidth={isSelected ? 2.2 : 1.3}
                />
                <circle cx={-boxW / 2 + 16} cy={0} r={4.5} fill={dotColor} />
                <text
                  x={-boxW / 2 + 28}
                  y={-4}
                  fill="#f8fafc"
                  fontSize="11.5"
                  fontWeight="700"
                >
                  {shortTitle}
                </text>
                <text
                  x={-boxW / 2 + 28}
                  y={14}
                  fill="#a5b4fc"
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
          className="mt-4 rounded-xl bg-indigo-950/55 border border-indigo-400/20 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2.5">
            {activeNode.group === 'users' ? (
              <Users className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <Sparkles className="w-4 h-4 text-cyan-300 shrink-0" />
            )}
            <span className="font-bold text-white">{resolveNodeTitle(activeNode)}</span>
            <span className="text-indigo-400">·</span>
            <span className="text-indigo-100/90">
              {activeNode.group === 'users'
                ? isKm
                  ? `គណនីសកម្ម ${activeNode.count}`
                  : `${activeNode.count} registered ${activeNode.count === 1 ? 'account' : 'accounts'}`
                : isKm
                  ? `ចំនួនប្រើប្រាស់ ${activeNode.count} ដង`
                  : `${activeNode.count} logged ${activeNode.count === 1 ? 'run' : 'runs'}`}
            </span>
          </div>
          <span className="text-[11px] text-indigo-300/80">
            {isKm
              ? 'ចុចលើ Node ណាមួយដើម្បីមើលព័ត៌មានលំអិត'
              : 'Click any node to inspect live traffic flow'}
          </span>
        </div>
      )}
    </div>
  );
}
