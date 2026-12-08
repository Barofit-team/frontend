// 이슈 #96: 준비 안내 음성 선정(D1·D3 F2)과 방향 구간 상태(D4) 순수 로직 검증
const fs = require('node:fs'), path = require('node:path'), ts = require('../node_modules/typescript'), assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '../src/components/workout-session/sessionAnnouncement.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const m = { exports: {} }; new Function('module', 'exports', 'require', compiled)(m, m.exports, require);
const { planExerciseIntro, nextDirectionSegment, composeExerciseStartText, DIRECTION_TTS_TEXT } = m.exports;

const sec = (t) => t.length; // 1자 = 1초(경계값 계산을 쉽게)
const NAME = 'NNNN'; // 4
const DIR = 'DD'; // 2
const REST = 'RRR'; // 3
const TIP_WITH_NAME = 'TTTTTT'; // 6, 이름 포함으로 간주
const plan = (remainingSeconds, over = {}) => planExerciseIntro({
  remainingSeconds, tip: TIP_WITH_NAME, name: NAME, nameInTip: true, direction: DIR, rest: '', speechSeconds: sec, ...over,
});

assert.deepEqual(DIRECTION_TTS_TEXT, { front: '정면을 바라봐 주세요.', side: '측면을 바라봐 주세요.' });

assert.equal(
  composeExerciseStartText({
    name: '푸시업',
    introTtsText: '푸시업을 시작할게요. 손을 어깨너비보다 약간 넓게 바닥에 짚어 주세요.',
    bodyView: 'side',
  }),
  '푸시업을 시작할게요. 측면을 바라봐 주세요. 손을 어깨너비보다 약간 넓게 바닥에 짚어 주세요.',
);
assert.equal(
  composeExerciseStartText({
    name: '점핑잭',
    introTtsText: '양팔을 벌리며 점프하세요.',
    bodyView: 'front',
  }),
  '점핑잭을 시작할게요. 정면을 바라봐 주세요. 양팔을 벌리며 점프하세요.',
);
assert.equal(
  composeExerciseStartText({
    name: '스쿼트',
    introTtsText: '발을 어깨너비로 벌려 주세요.',
    bodyView: null,
  }),
  '스쿼트를 시작할게요. 발을 어깨너비로 벌려 주세요.',
);
console.log('PASS: composeExerciseStartText (opening + direction + posture)');

// 정책 4.1 표
assert.deepEqual(plan(8), { lead: DIR, tip: true, direction: true, reservedSeconds: 8 }, '팁·방향 모두 가능: 방향 → 이름+팁');
assert.deepEqual(plan(7), { lead: '', tip: true, direction: false, reservedSeconds: 6 }, '팁 가능, 방향 예산 부족: 이름+팁만(F2 예외, 재시도 후보 유지)');
assert.deepEqual(plan(6, { direction: '' }), { lead: '', tip: true, direction: false, reservedSeconds: 6 }, '팁 가능, 방향 불필요');
const LONG_TIP = 'T'.repeat(20);
// 묶음 'NNNN DD' = 7초(공백 포함)
assert.deepEqual(plan(7, { tip: LONG_TIP }), { lead: `${NAME} ${DIR}`, tip: false, direction: true, reservedSeconds: 7 }, '팁 불가(D1: 예약 제외, 예산 차감 없음) → 이름·방향 묶음');
assert.deepEqual(plan(5, { tip: LONG_TIP, direction: '' }), { lead: NAME, tip: false, direction: false, reservedSeconds: 4 }, '팁 불가, 방향 불필요 → 이름');
assert.deepEqual(plan(6, { tip: LONG_TIP }), { lead: '', tip: false, direction: false, reservedSeconds: 0 }, 'D3: 묶음(7초)이 안 들어가면 이름(4초)만 들어가도 함께 생략');
assert.deepEqual(plan(3, { direction: '' }), { lead: '', tip: false, direction: false, reservedSeconds: 0 }, '이름도 못 읽으면 생략');
// 팁 원문에 이름이 없는 예외 문구: 팁이 선정돼도 별도 이름 + 방향 묶음
assert.deepEqual(plan(13, { nameInTip: false }), { lead: `${NAME} ${DIR}`, tip: true, direction: true, reservedSeconds: 13 });
assert.deepEqual(plan(11, { nameInTip: false }), { lead: '', tip: true, direction: false, reservedSeconds: 6 }, '예외 문구도 묶음이 안 되면 함께 생략');
// 팁 없음(introTtsText 빈 값): 이름·방향
assert.deepEqual(plan(10, { tip: '' }), { lead: `${NAME} ${DIR}`, tip: false, direction: true, reservedSeconds: 7 });
// 휴식 안내는 최하위, 선정되면 맨 앞
assert.deepEqual(plan(12, { rest: REST }), { lead: `${REST} ${DIR}`, tip: true, direction: true, reservedSeconds: 8 }, '휴식 → 방향 → 이름+팁');
assert.deepEqual(plan(10, { rest: REST }), { lead: DIR, tip: true, direction: true, reservedSeconds: 8 }, '시간 부족: 휴식 안내부터 생략');
assert.deepEqual(plan(0), { lead: '', tip: false, direction: false, reservedSeconds: 0 }, '준비시간 0초: 모두 생략');
console.log('PASS: #96 D1/D3 F2 selection table (tip > name = direction > rest, impossible tip not reserved)');

// D4 방향 구간: 정상 완료만 기록, 방향이 바뀌거나 미지원이면 새 구간
function run(steps) {
  let segment = { view: null, done: false };
  return steps.map(([view, completes]) => {
    const r = nextDirectionSegment(segment, view);
    segment = r.segment;
    if (r.needed && completes) segment = { view, done: true };
    return r.needed;
  });
}
assert.deepEqual(run([['side', true], ['side', true], ['side', true]]), [true, false, false], '측면 → 측면 → 측면');
assert.deepEqual(run([['front', true], ['front', true], ['front', true]]), [true, false, false], '정면 연속');
assert.deepEqual(run([['front', true], ['side', true], ['side', true], ['front', true]]), [true, true, false, true], '정면 → 측면 → 측면 → 정면');
assert.deepEqual(run([['front', true], ['side', false], ['side', true]]), [true, true, true], '측면 생략 → 다음 측면에서 재시도');
assert.deepEqual(run([['front', true], ['side', false], ['front', true]]), [true, true, true], '정면 성공 → 측면 생략 → 정면도 안내(이전 성공 방향만 비교하지 않음)');
assert.deepEqual(run([['side', true], [null, false], ['side', true]]), [true, false, true], '미지원(null)은 안내 없이 구간 무효화 → 다음 지원 종목 재평가');
console.log('PASS: #96 D4 direction segment (repeat skip, retry after skip/error, reset on change or unsupported)');
