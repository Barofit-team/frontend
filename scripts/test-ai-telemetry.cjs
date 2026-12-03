const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../node_modules/typescript');
function load(relative, dependencies = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const module = {exports:{}};
  new Function('require', 'module', 'exports', compiled)(name => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    throw new Error(`Unexpected dependency ${name}`);
  }, module, module.exports);
  return module.exports;
}
const { createAiFailureBuffer } = load('src/services/aiFailureBuffer.ts');
const event = {code:'INFERENCE_FAILED',platform:'IOS',appVersion:'1.0.0',osVersion:'27.2',modelVersion:'model-sha',analyzerVersion:'analyzer-sha',occurredAt:'2026-12-02T00:00:00Z',occurrences:1};
(async () => {
  let now = 0, owner = 'owner-A', seq = 0, tokenReads = 0;
  const timers = new Map(), sent = [];
  const buffer = createAiFailureBuffer({token: async () => { tokenReads++; return owner; }, now: () => now,
    schedule: (fn, delay) => { timers.set(++seq, {fn,delay}); return seq; }, cancel: id => timers.delete(id),
    send: async (events, token) => sent.push({events,token})});
  for (let i=0;i<200;i++) await buffer.record(event);
  assert.equal(timers.size,1);
  assert.equal(tokenReads,1,'repeated frame errors must not read secure storage per frame');
  await buffer.flush();
  assert.equal(sent.length,1);
  assert.equal(sent[0].events[0].occurrences,100);
  assert.deepEqual(Object.keys(sent[0].events[0]).sort(),Object.keys(event).sort());
  await buffer.record(event); await buffer.flush(); assert.equal(sent.length,1,'cooldown prevents repeated transmissions');
  now = 300001; await buffer.flush(); assert.equal(sent.length,2);
  await buffer.record({...event,code:'MODEL_INIT_FAILED'});
  owner = 'owner-B'; await buffer.flush(); assert.equal(sent.length,2,'old account reports must be dropped');
  await buffer.record({...event,code:'CAMERA_PERMISSION_DENIED'}); await buffer.flush(); assert.equal(sent.length,2,'permission refusal is not an AI failure');
  owner = null; await buffer.record(event); assert.equal(timers.size,0);
  let attempts = 0;
  const failed = createAiFailureBuffer({token:async()=> 'owner', send:async()=>{attempts++;throw Error('offline');},schedule:()=>1,cancel:()=>{}});
  await failed.record(event); await failed.flush(); await failed.flush(); assert.equal(attempts,1,'no recursive reporting or retries');

  // Native errors are filtered before serialization; messages and frames are never forwarded.
  const reports = [];
  const react = {useCallback: fn=>fn, createElement: (_component,props)=>props};
  const native = load('modules/barofit-pose-camera/src/index.ts', {
    react,
    'expo-modules-core': {requireOptionalNativeModule:()=>({})},
    expo: {requireNativeView:()=>()=>{}},
    '@/services/aiFailureTelemetry': {reportAiFailure: code=>reports.push(code)},
  });
  const props = native.PoseCameraView({});
  props.onPoseError({nativeEvent:{code:'CAMERA_PERMISSION_DENIED',message:'private'}});
  props.onPoseError({nativeEvent:{code:'MODEL_INIT_FAILED',message:'private URL token'}});
  props.onPoseError({nativeEvent:{code:'INFERENCE_FAILED',message:'private coordinates'}});
  assert.deepEqual(reports,['MODEL_INIT_FAILED','INFERENCE_FAILED']);
  // Exercise the production adapter: metadata only, authenticated request, no apiFetch logging.
  const originalFetch = global.fetch;
  process.env.EXPO_PUBLIC_API_URL = 'https://example.test';
  const requests = [];
  global.fetch = async (url, init) => { requests.push({url,init}); return {ok:true}; };
  const telemetry = load('src/services/aiFailureTelemetry.ts', {
    'expo-constants': {default:{expoConfig:{version:'1.0.0'}},__esModule:true},
    'react-native': {Platform:{OS:'ios',Version:'27.2'}},
    '@/services/tokenStorage': {tokenStorage:{getAccessToken:async()=> 'test-token'}},
    '@/services/aiFailureBuffer': {createAiFailureBuffer},
    '@/constants/aiBuildMetadata': {AI_BUILD_METADATA:{modelVersion:'model-sha',analyzerVersion:'analyzer-sha'}},
  });
  telemetry.reportAiFailure('INFERENCE_FAILED'); await Promise.resolve();
  await telemetry.flushAiFailures();
  assert.equal(requests.length,1);
  const payload = JSON.parse(requests[0].init.body);
  assert.equal(requests[0].init.headers.Authorization,'Bearer test-token');
  assert.equal(payload.events[0].code,'INFERENCE_FAILED');
  assert.equal(payload.events[0].platform,'IOS');
  assert.ok(!JSON.stringify(payload).includes('test-token'));
  assert.deepEqual(Object.keys(payload.events[0]).sort(),Object.keys(event).sort());
  telemetry.clearAiFailures(); global.fetch = originalFetch;
  buffer.clear(); failed.clear();
  console.log('PASS: batching, deduplication, bounded counts, account isolation, no retry, native error filtering/privacy');
})().catch(error=>{console.error(error);process.exitCode=1;});
