// 학생 코드를 화면과 따로 돌리는 작업자. 오래 계산해도 화면이 멈추지 않는다.
'use strict';
const NAME = 'practice.js';
let kit = null;

function report(error) {
  if (error?.name === 'Stop') { postMessage({ type: 'done', note: error.message }); return; }
  // 오류가 난 자리 가운데 학생 코드의 첫 줄. 함수 머리 두 줄을 뺀다
  const line = error?.line ?? Number(new RegExp(`${NAME}:(\\d+)`).exec(String(error?.stack ?? ''))?.[1] ?? 2) - 2;
  postMessage({ type: 'error', message: String(error?.message ?? error), line: Math.max(line, 0) });
}

async function run({ code, cfg, input, needs }) {
  try {
    kit = await import('./kit.js');
    const { guardLoops } = await import('./guard.js');
    kit.setup(cfg, input);
    if (needs) await kit.startTensorflow();
    const tools = kit.tools();
    const Make = Object.getPrototypeOf(async () => {}).constructor;
    const work = new Make(...Object.keys(tools), `${guardLoops(code)}\n//# sourceURL=${NAME}`);
    postMessage({ type: 'started' });
    kit.alive();
    await work(...Object.values(tools));
    await kit.finish();
    postMessage({ type: 'done' });
  } catch (error) { report(error); }
}

self.addEventListener('message', ({ data }) => {
  if (data.type === 'run') run(data);
  else kit?.receive(data);
});
self.addEventListener('unhandledrejection', (e) => { e.preventDefault(); report(e.reason); });
