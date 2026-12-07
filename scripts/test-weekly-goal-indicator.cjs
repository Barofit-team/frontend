// View-only regression checks: no device, account, storage or network calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
function load(relative) {
  const filename = path.join(root, relative);
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(output, {
    module, exports: module.exports,
    require(id) {
      if (id.endsWith('/ReportCompletionCount')) return {ReportCompletionCount: 'ReportCompletionCount'};
      if (id === 'expo-router') return { router: { push() {} } };
      if (id === 'react-native') return { Pressable: 'Pressable', View: 'View', Text: 'Text', StyleSheet: { create: styles => styles } };
      if (id === 'expo-image') return { Image: 'Image' };
      if (id === 'expo-font') return { useFonts: () => [true] };
      if (id.startsWith('@/assets/')) return id;
      if (id.startsWith('@/')) return load('src/' + id.slice(2) + '.ts');
      return require(id);
    },
  }, { filename });
  return module.exports;
}
const { WeeklyGoalIndicator } = load('src/components/home/WeeklyGoalIndicator.tsx');
const { WeeklyGoalColors } = load('src/constants/designTokens.ts');
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
function text(tree) {
  if (tree == null || typeof tree === 'boolean') return '';
  if (typeof tree !== 'object') return String(tree);
  return Array.isArray(tree) ? tree.map(text).join('') : text(tree.props?.children);
}
function render(goal, done, total, streak) {
  const progress = Object.freeze({ weekStart: '2026-11-23', weeklyGoal: goal, goalProgress: done,
    completedCount: total, streakWeeks: streak, completedDates: Object.freeze([]) });
  const before = JSON.stringify(progress);
  const tree = WeeklyGoalIndicator({ progress });
  assert.equal(JSON.stringify(progress), before, 'render must not mutate server data');
  return { tree, all: nodes(tree), progress };
}
function hasAsset(all, name) { return all.some(n => n.props?.source?.endsWith?.('/' + name + '.svg')); }

for (const goal of [2, 3, 4, 5, 6, 7]) {
  test(`goal ${goal}: every existing activation threshold maps to the same filled slots`, () => {
    for (let done = 0; done <= goal; done++) {
      const { tree, all } = render(goal, done, 12, 6);
      assert.equal(all.filter(n => n.props?.source?.endsWith?.('/pending-dot.svg')).length, goal - done);
      assert.ok(hasAsset(all, 'progress-flame'));
      assert.equal(hasAsset(all, 'streak-achieved'), done === goal);
      assert.equal(hasAsset(all, 'streak-idle'), done !== goal);
      assert.ok(text(tree).includes('완료 12회'), 'completedCount must not be replaced by goalProgress');
      assert.ok(text(tree).includes('6주 연속'), 'streakWeeks must not be recalculated or incremented');
      assert.ok(all.some(n => n.props?.accessibilityLabel === `주간 목표 ${goal}회 중 ${done}회 달성`));
      if (done === goal) {
        assert.ok(all.some(n => Array.isArray(n.props?.style) && n.props.style.some(s => s?.backgroundColor === WeeklyGoalColors.streakAchievedBackground)));
      }
    }
  });
}
test('null data retains loading labels and does not invent a goal or streak', () => {
  const tree = WeeklyGoalIndicator({ progress: null });
  const all = nodes(tree);
  assert.equal(text(tree), '완료 ——주 연속');
  assert.ok(all.some(n => n.props?.accessibilityLabel === '주간 진행률 확인 중'));
  assert.ok(!hasAsset(all, 'progress-flame'));
  assert.ok(!hasAsset(all, 'pending-dot'));
});
test('missing streak and zero streak remain distinct, even on a completed week', () => {
  assert.ok(text(render(3, 3, 3, undefined).tree).includes('—주 연속'));
  assert.ok(text(render(3, 3, 3, 0).tree).includes('0주 연속'));
});
test('zero goal never shows an achievement; excess completions keep the supplied total', () => {
  const zero = render(0, 0, 0, 0);
  assert.ok(!hasAsset(zero.all, 'streak-achieved'));
  assert.ok(!hasAsset(zero.all, 'progress-flame'));
  const excess = render(3, 5, 9, 2);
  assert.ok(text(excess.tree).includes('완료 9회'));
  assert.ok(text(excess.tree).includes('2주 연속'));
  assert.ok(hasAsset(excess.all, 'streak-achieved'));
  assert.ok(!hasAsset(excess.all, 'pending-dot'));
});


test('report variant preserves server counts and connects the fill to its flame for every goal', () => {
  for (const weeklyGoal of [2, 3, 4, 5, 6, 7]) for(let goalProgress = 0; goalProgress <= weeklyGoal; goalProgress++) {
    const tree = WeeklyGoalIndicator({variant:'report', progress:{weeklyGoal,goalProgress,completedCount:9,streakWeeks:2,completedDates:[]}});
    const all = nodes(tree);
    assert.ok(text(tree).includes('이번 주 '));
    assert.ok(all.some(n=>n.type === 'ReportCompletionCount' && n.props.count === 9));
    assert.ok(!text(tree).includes('주 연속'));
    assert.equal(all.filter(n => n.props?.source?.endsWith?.('/pending-dot.svg')).length, weeklyGoal-goalProgress);
    assert.ok(all.some(n => Array.isArray(n.props?.style) && n.props.style.some(s => s?.right === 128 - 116 * goalProgress / weeklyGoal)));
  }
});
