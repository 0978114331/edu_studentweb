import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInteractiveChartLayout,
  resolveNearestChartPointIndex,
} from './chartTooltip';

test('computeInteractiveChartLayout flags empty vs populated data and builds areaPath', () => {
  const empty = computeInteractiveChartLayout({
    values: [0, 0, 0, 0],
    labels: ['D1', 'D2', 'D3', 'D4'],
  });
  assert.equal(empty.hasData, false);
  assert.equal(empty.areaPath, '');
  assert.equal(empty.points.length, 4);

  const active = computeInteractiveChartLayout({
    values: [0, 100, 250, 150],
    labels: ['Dec 19', 'Dec 20', 'Dec 21', 'Dec 22'],
  });
  assert.equal(active.hasData, true);
  assert.ok(active.primaryPath.startsWith('M '));
  assert.ok(active.areaPath.endsWith(' Z'));
  assert.equal(active.points[2].label, 'Dec 21');
  assert.equal(active.points[2].value, 250);
  // Highest value should have smallest y (closest to topY)
  assert.ok(active.points[2].y < active.points[1].y);
});

test('computeInteractiveChartLayout handles single-point and secondary series cleanly', () => {
  const layout = computeInteractiveChartLayout({
    values: [500],
    secondaryValues: [500],
    labels: ['12-22'],
  });
  assert.equal(layout.points.length, 2);
  assert.equal(layout.points[1].value, 500);
  assert.equal(layout.points[1].secondaryValue, 500);
  assert.equal(layout.points[1].label, '12-22');
  assert.ok(layout.secondaryPath.startsWith('M '));
});

test('resolveNearestChartPointIndex snaps pointer position to nearest plotted point', () => {
  const layout = computeInteractiveChartLayout({
    values: [10, 40, 20, 90],
    width: 280,
  });
  assert.equal(resolveNearestChartPointIndex(layout.points, 0, 280), 0);
  assert.equal(resolveNearestChartPointIndex(layout.points, 0.34, 280), 1);
  assert.equal(resolveNearestChartPointIndex(layout.points, 0.67, 280), 2);
  assert.equal(resolveNearestChartPointIndex(layout.points, 1, 280), 3);
  assert.equal(resolveNearestChartPointIndex([], 0.5, 280), null);
});
