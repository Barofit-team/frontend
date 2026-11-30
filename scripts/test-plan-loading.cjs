const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
let progress=0,effects=[],interval,timeout,finished=0;
const refs=[];let ri=0;
const react={useState:()=>[progress,fn=>progress=fn(progress)],useEffect:fn=>effects.push(fn),useRef:value=>refs[ri++]??(refs[ri-1]={current:value}),createElement:()=>null};
const deps={react:{__esModule:true,default:react,...react},'react-native':{StyleSheet:{create:v=>v},Text:()=>{},View:()=>{}},'expo-image':{Image:()=>{}},'expo-font':{useFonts:()=>{}}};
const code=ts.transpileModule(fs.readFileSync('src/components/onboarding/PlanLoading.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React}}).outputText;
const m={exports:{}};
new Function('require','module','exports','setInterval','clearInterval','setTimeout','clearTimeout',code)(id=>{if(id.includes('assets/fonts'))return {};return deps[id]},m,m.exports,fn=>{interval=fn;return 1},()=>{},fn=>{timeout=fn;return 1},()=>{});
function render(done){ri=0;effects=[];m.exports.PlanLoading({done,onFinished:()=>finished++});effects.forEach(fn=>fn())}
render(false);for(let i=0;i<150;i++)interval();assert.equal(progress,90);assert.equal(finished,0);
render(true);for(let i=0;i<20;i++)interval();assert.equal(progress,100);render(true);timeout();assert.equal(finished,1);timeout=null;render(true);assert.equal(timeout,null);assert.equal(finished,1);
console.log('PASS: loading waits at 90 until server ready, reaches 100, finishes once');

for(const value of [0,25,50,90,100]){
 const svg=Buffer.from(m.exports.ringSource(value).split(',')[1],'base64').toString();
 assert.match(svg,/width="130" height="130"/);
 assert.doesNotMatch(svg,/transform=/);
 if(value>0&&value<100)assert.match(svg,/M 65 6.5 A 58.5 58.5 0 [01] 1 /);
 if(value===25)assert.match(svg,/1 123.5 65/);
 if(value===100)assert.equal((svg.match(/<circle/g)||[]).length,2);
}
