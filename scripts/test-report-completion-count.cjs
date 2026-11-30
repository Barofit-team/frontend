const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const hooks=[];let index=0,effect,starts=0,target,timer;
const moduleValue={exports:{}};
const code=ts.transpileModule(fs.readFileSync('src/components/workout-result/ReportCompletionCount.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
class Value {constructor(v){this.value=v}setValue(v){this.value=v}interpolate(config){return config}}
const deps={react:{useRef:v=>hooks[index++]??(hooks[index-1]={current:v}),useEffect:fn=>effect=fn},'react-native':{View:'View',Text:'Text',StyleSheet:{create:v=>v},Animated:{Value,View:'AnimatedView',timing:(v,config)=>({start(){starts++;target=config.toValue;v.setValue(target)},stop(){}})},Easing:{out:v=>v,cubic:'cubic'}}};
new Function('require','module','exports','setTimeout','clearTimeout',code)(id=>deps[id]??require(id),moduleValue,moduleValue.exports,fn=>{timer=fn;return 1},()=>timer=null);
function render(count){index=0;return moduleValue.exports.ReportCompletionCount({count})}
render(null);effect();assert.equal(starts,0);
render(3);let cleanup=effect();cleanup(); // Strict Mode rehearsal must not consume the animation.
render(3);cleanup=effect();timer();assert.equal(starts,1);assert.equal(target,1);
cleanup();render(3);effect();assert.equal(starts,1);
render(4);effect();assert.equal(starts,1,'Refetch must not replay');
hooks.length=0;render(0);effect();assert.equal(starts,1,'Zero never animates from negative one');
console.log('PASS: wait for data, one-shot increment, final value, Strict Mode, refetch and zero-count handling');
