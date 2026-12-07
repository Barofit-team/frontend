// Weekly goal sync: the completion popup must only follow a successful Workout visit.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

const filename = path.resolve(__dirname, '../src/services/weeklyGoalSync.ts');
const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

async function run(results, switchAccount = false) {
  const alerts = [];
  let visits = 0;
  let user = { id: 'a' };
  const module = { exports: {} };
  vm.runInNewContext(output, {
    module, exports: module.exports,
    require(id) {
      if (id === 'react-native') return { Alert: { alert: title => alerts.push(title) } };
      if (id === '@/stores/useAuthStore') return { useAuthStore: { getState: () => ({ user }) } };
      if (id === '@/services/engagementService') return {
        visitEngagement: async () => {
          if (switchAccount) user = { id: 'b' };
          if (!results[visits++]) throw new Error('workout unavailable');
        },
      };
      throw new Error(id);
    },
  });
  const ok = await module.exports.syncWeeklyGoal();
  return { ok, visits, alerts };
}

test('success shows the completion popup once', async () => {
  assert.deepEqual(await run([true]), { ok: true, visits: 1, alerts: ['변경완료!'] });
});
test('one failure is retried', async () => {
  assert.deepEqual(await run([false, true]), { ok: true, visits: 2, alerts: ['변경완료!'] });
});
test('final failure shows only the sync failure notice', async () => {
  assert.deepEqual(await run([false, false]), { ok: false, visits: 2, alerts: ['동기화 실패'] });
});
test('no popup for a different account', async () => {
  assert.deepEqual((await run([true], true)).alerts, []);
  assert.deepEqual((await run([false, false], true)).alerts, []);
});
