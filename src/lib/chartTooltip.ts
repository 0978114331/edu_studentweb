export interface InteractiveChartPoint {
  x: number;
  y: number;
  value: number;
  secondaryY?: number;
  secondaryValue?: number;
  label: string;
}

export interface InteractiveChartLayout {
  width: number;
  height: number;
  baseY: number;
  topY: number;
  points: InteractiveChartPoint[];
  hasData: boolean;
  primaryPath: string;
  areaPath: string;
  secondaryPath: string;
}

export function buildSmoothSvgPath(coords: ReadonlyArray<{ x: number; y: number }>): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const curr = coords[i];
    const next = coords[i + 1];
    const midX = ((curr.x + next.x) / 2).toFixed(1);
    d += ` C ${midX} ${curr.y.toFixed(1)}, ${midX} ${next.y.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
  }
  return d;
}

export function computeInteractiveChartLayout(options: {
  values: readonly number[];
  secondaryValues?: readonly number[];
  labels?: readonly string[];
  width?: number;
  height?: number;
  baseY?: number;
  topY?: number;
  padX?: number;
  flatBaseline?: boolean;
}): InteractiveChartLayout {
  const width = options.width ?? 280;
  const height = options.height ?? 56;
  const baseY = options.baseY ?? 46;
  const topY = options.topY ?? 10;
  const padX = options.padX ?? 6;

  const rawValues = options.values.length >= 2
    ? [...options.values]
    : options.values.length === 1
      ? [0, options.values[0]]
      : [0, 0, 0, 0, 0, 0];

  const rawLabels = rawValues.map((_, idx) => {
    if (options.labels && options.values.length >= 2 && options.labels[idx]) {
      return String(options.labels[idx]);
    }
    if (options.labels && options.values.length === 1) {
      return idx === 0 ? 'Start' : String(options.labels[0] ?? 'Now');
    }
    return `#${idx + 1}`;
  });

  const secValues = options.secondaryValues
    ? options.values.length === 1 && options.secondaryValues.length === 1
      ? [0, options.secondaryValues[0]]
      : rawValues.map((_, idx) => Number(options.secondaryValues?.[idx] ?? 0) || 0)
    : null;

  const combined = [...rawValues, ...(secValues ?? [])];
  const minVal = Math.min(0, ...combined);
  const maxVal = Math.max(0, ...combined);
  const span = maxVal - minVal;
  const hasData = combined.some((v) => Math.abs(v) > 0);

  const points: InteractiveChartPoint[] = rawValues.map((val, idx) => {
    const x = padX + (idx / Math.max(1, rawValues.length - 1)) * (width - padX * 2);
    let y = baseY;
    if (options.flatBaseline) {
      y = val > 0 ? topY + 6 : baseY;
    } else if (span > 0) {
      y = baseY - ((val - minVal) / span) * (baseY - topY);
    }

    let secondaryY: number | undefined;
    let secondaryValue: number | undefined;
    if (secValues) {
      secondaryValue = secValues[idx];
      if (options.flatBaseline) {
        secondaryY = secondaryValue > 0 ? topY + 6 : baseY;
      } else if (span > 0) {
        secondaryY = baseY - ((secondaryValue - minVal) / span) * (baseY - topY);
      } else {
        secondaryY = baseY;
      }
    }

    return {
      x,
      y,
      value: val,
      secondaryY,
      secondaryValue,
      label: rawLabels[idx],
    };
  });

  const primaryPath = buildSmoothSvgPath(points);
  const last = points[points.length - 1];
  const first = points[0];
  const areaPath =
    points.length >= 2 && hasData
      ? `${primaryPath} L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`
      : '';
  const secondaryPath = secValues
    ? buildSmoothSvgPath(points.map((pt) => ({ x: pt.x, y: pt.secondaryY ?? baseY })))
    : '';

  return {
    width,
    height,
    baseY,
    topY,
    points,
    hasData,
    primaryPath,
    areaPath,
    secondaryPath,
  };
}

export function resolveNearestChartPointIndex(
  points: ReadonlyArray<{ x: number }>,
  pointerRatio: number,
  width: number
): number | null {
  if (points.length === 0) return null;
  const clampedRatio = Math.min(1, Math.max(0, pointerRatio));
  const targetX = clampedRatio * width;
  let bestIdx = 0;
  let bestDist = Math.abs(points[0].x - targetX);
  for (let i = 1; i < points.length; i++) {
    const dist = Math.abs(points[i].x - targetX);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}
