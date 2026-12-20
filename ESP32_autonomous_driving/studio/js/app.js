// 시작: 왼쪽 단계 목록, 오른쪽 실습 화면과 설정·코드
import { cfg, settings } from './settings.js';
import { STEPS, WORKS } from './steps.js';
import * as store from './store.js';
import { runner } from './runner.js';
import { link } from './car.js';
import { CodePanel } from './editor.js';
import { ControlScreen, DriveScreen, TrainScreen, carPanel } from './screens.js';
import { chooseFolder, chooseModel, photoManager, modelManager, exportModel } from './library.js';
import { boardWindow } from './board.js';
import { LICENSES } from './libs.js';
import { h, icon, button, link as linkButton, equal, row, notice, openDialog, settingsGroup, maskLoader, toast } from './ui.js';

const STATES = { '': '시작 전', open: '하는 중', done: '완료' };
const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* 저장하지 못해도 계속 */ } };

// ---------------------------------------------------------
// 화면 크기와 테마
// ---------------------------------------------------------
const dark = matchMedia('(prefers-color-scheme: dark)');
function applyLook() {
  const on = cfg.theme === 'dark' || (cfg.theme === 'system' && dark.matches);
  const root = document.documentElement;
  root.dataset.theme = on ? 'dark' : 'light';
  const grow = Math.min(Math.max(Math.min(innerWidth / 1500, innerHeight / 820), 1), 1.45); // 큰 화면에서는 글자와 단추도 크게
  root.style.fontSize = `${(cfg.ui_font * 4 / 3 * grow).toFixed(2)}px`;
  const rem = parseFloat(root.style.fontSize); // 글자를 키우면 좁은 화면과 같다
  root.toggleAttribute('data-narrow', innerWidth / rem < (document.querySelector('.side.code') ? 76 : 66));
  root.toggleAttribute('data-middle', innerWidth / rem < 94);
  root.toggleAttribute('data-short', innerHeight / rem < 57);
  root.style.setProperty('--code-font', `${cfg.code_font}px`);
}
dark.addEventListener('change', applyLook);
addEventListener('resize', applyLook);
settings.addEventListener('change', applyLook);
applyLook();

// ---------------------------------------------------------
// 진행: 실습마다 ''(시작 전), 'open'(하는 중), 'done'(완료)
// ---------------------------------------------------------
const progress = (() => { try { return JSON.parse(localStorage.getItem('ai_driving_progress')) ?? {}; } catch { return {}; } })();
const setProgress = (name, state) => { progress[name] = state; save('ai_driving_progress', JSON.stringify(progress)); drawMenu(); };
const stepState = (i) => {
  const states = WORKS.filter((w) => w.step === i).map((w) => progress[w.name]);
  return states.includes('done') ? 'done' : states.some(Boolean) ? 'open' : '';
};

// ---------------------------------------------------------
// 왼쪽 단계 목록
// ---------------------------------------------------------
const list = h('nav.steps-list', { 'aria-label': '단계' });
const count = h('span.headline.grow'), fill = h('i');
const clear = linkButton('초기화', async () => {
  if (await notice('진행 초기화', '모든 실습을 「시작 전」으로 되돌릴까요?', '코드, 사진, 모델은 유지됩니다.', '초기화')) {
    for (const key in progress) delete progress[key];
    save('ai_driving_progress', '{}');
    drawMenu();
    drawHead();
  }
}, '모든 실습을 「시작 전」으로 되돌립니다. 코드와 사진은 유지됩니다.');
const logo = h('img', { src: 'icon.svg', alt: '', style: 'width: 2rem; height: 2rem' });
let openStep = 0, work = null, screen = null;

const badge = (text, state) => h('span.badge', { 'aria-hidden': 'true' }, state === 'done' ? icon('check') : text);
const steps = STEPS.map((step, i) => {
  const small = h('small'), head = h('button', { type: 'button', onclick: () => { openStep = openStep === i ? -1 : i; drawMenu(); } });
  const items = step.groups.flatMap((g) => g.works).map((w) => {
    const item = h('button.work-item', { type: 'button', onclick: () => choose(w.name) });
    return [w.name, item, w.title];
  });
  const body = h('div.works', {}, step.groups.map((g) => [h('h3', {}, g.title), g.works.map((w) => items.find(([name]) => name === w.name)[1])]));
  const node = h('div.step', {}, head, body);
  list.append(node);
  return { step, node, head, small, body, items };
});

function drawMenu() {
  steps.forEach(({ step, node, head, small, body, items }, i) => {
    const state = stepState(i);
    node.dataset.state = state;
    small.textContent = STATES[state];
    head.replaceChildren(badge(String(i + 1), state), h('span', {}, h('span.name', {}, step.title), small), icon('right'));
    head.setAttribute('aria-expanded', String(openStep === i));
    body.hidden = openStep !== i;
    for (const [name, item, title] of items) {
      const mine = progress[name] ?? '';
      item.dataset.state = mine;
      item.setAttribute('aria-current', String(work?.name === name));
      item.title = STATES[mine];
      item.replaceChildren(badge('', mine), title);
    }
  });
  const done = STEPS.filter((_, i) => stepState(i) === 'done').length;
  count.textContent = `${STEPS.length}단계 중 ${done}단계 완료`;
  fill.style.width = `${done / STEPS.length * 100}%`;
  clear.disabled = !Object.values(progress).some(Boolean);
}

// ---------------------------------------------------------
// 오른쪽 위: 제목과 실행 단추
// ---------------------------------------------------------
const where = h('div.where'), title = h('h1.title'), text = h('p.soft');
const run = button('바로 실행', () => (runner.state === 'idle' ? start() : runner.stop()), 'main', '', ['학습 취소']);
const showCode = button('코드 보기', () => side(sideTab === 'code' ? 'settings' : 'code'), '', '실습 코드를 보고 고칩니다.');
const finish = button('완료하기', () => {
  const done = progress[work.name] === 'done';
  setProgress(work.name, done ? 'open' : 'done');
  drawHead();
  toast(done ? '완료를 취소했습니다.' : '완료했습니다.');
}, '', '', ['완료 취소']);
const next = button('다음 단계', () => {
  const names = WORKS.filter((w) => w.step === work.step + 1);
  choose((names.find((w) => progress[w.name] === 'open') ?? names[0]).name);
});

function drawHead() {
  const state = progress[work.name] ?? '', on = runner.state !== 'idle', more = work.step + 1 < STEPS.length;
  where.textContent = `${work.step + 1}단계  ›  ${STEPS[work.step].title}`;
  title.textContent = work.title;
  text.textContent = work.text;
  run.textContent = on ? (work.screen === 'train' ? '학습 취소' : '멈추기') : '바로 실행';
  run.className = `button ${on ? 'stop' : 'main'}`;
  run.title = on ? (work.screen === 'train' ? '모델을 저장하지 않고 멈춥니다.' : '') : '지금 코드를 실행합니다.';
  showCode.classList.toggle('on', sideTab === 'code');
  finish.textContent = state === 'done' ? '완료 취소' : '완료하기';
  finish.disabled = !state;
  finish.title = state ? '' : '실습을 먼저 실행하세요.';
  next.disabled = !more;
  next.title = more ? `${work.step + 2}단계 ${STEPS[work.step + 1].title}` : '마지막 단계입니다.';
}

// ---------------------------------------------------------
// 설정과 코드
// ---------------------------------------------------------
const panel = h('div.settings', { 'aria-label': '설정' }), code = new CodePanel();
const sideTabs = [['settings', '설정'], ['code', '코드']].map(([key, words]) => h('button', { type: 'button', role: 'tab', 'data-tab': key, onclick: () => side(key) }, words));
const sideNode = h('aside.side', {}, h('div.tabs', { role: 'tablist' }, sideTabs), panel, code.node);
let sideTab = 'settings', groups = [];

function side(key) {
  sideTab = key;
  panel.hidden = key !== 'settings';
  code.node.hidden = key !== 'code';
  sideNode.classList.toggle('code', key === 'code');
  sideTabs.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === key)));
  applyLook();
  if (key === 'code') code.shown();
  if (work) drawHead();
}
settings.addEventListener('change', () => groups.forEach((g) => g.refresh()));

function drawSettings() {
  groups = [...work.settings, 'screen', 'editor'].map((name) => settingsGroup(name, (body, setters) => {
    if (name === 'car') carPanel(body, setters);
    if (name === 'view') body.append(maskLoader());
    if (name === 'collect') {
      screen.collectPanel(body, (kind) => chooseFolder(kind, true));
      body.append(h('div.last', {}, linkButton('모은 사진 보기', () => photoManager(screen.folder?.name))));
    }
  }));
  panel.replaceChildren(...groups.map((g) => g.node));
}

// ---------------------------------------------------------
// 오류 알림
// ---------------------------------------------------------
const banner = h('div.banner', { role: 'alert', hidden: true });
function showError({ line, message }) {
  banner.replaceChildren(h('p', {}, line ? h('b', {}, `${line}번째 줄  `) : '', message),
    line ? button('코드에서 보기', () => { side('code'); code.goTo(line); }) : '', h('button.close', { type: 'button', 'aria-label': '알림 닫기', onclick: () => { banner.hidden = true; code.unmark(); } }, icon('close')));
  banner.hidden = false;
  code.mark(line);
  code.print([`${line ? `${line}번째 줄: ` : ''}${message}`]);
}

// ---------------------------------------------------------
// 실습 고르기와 실행
// ---------------------------------------------------------
const place = h('div.work');
async function choose(name) {
  if (work?.name === name) return;
  if (runner.state !== 'idle') {
    if (runner.work.screen === 'train' && !(await notice('학습 중', '학습을 멈추고 옮길까요?', '지금까지 학습한 내용은 저장되지 않습니다. 저장하려면 [학습 마치기]를 누르세요.', '멈추고 옮기기'))) return;
    runner.stop();
  }
  work = WORKS.find((w) => w.name === name) ?? WORKS[0];
  save('ai_driving_last', work.name);
  openStep = work.step;
  banner.hidden = true;
  screen?.close();
  runner.useFolder(null);
  screen = new { control: ControlScreen, drive: DriveScreen, train: TrainScreen }[work.screen](work, exportModel);
  screen.node.addEventListener('run', () => start());
  place.replaceChildren(screen.node, sideNode);
  screen.node.prepend(banner);
  drawSettings();
  drawMenu();
  drawHead();
  await code.open(work.name);
}

async function start() {
  if (runner.state !== 'idle') return;
  banner.hidden = true;
  code.unmark();
  code.clear();
  const controls = screen.start();
  if (!progress[work.name]) setProgress(work.name, 'open');
  document.activeElement?.blur?.();
  await runner.start(work, await code.text(), controls);
}

runner.answers = {
  folder: async ({ kind }) => (await chooseFolder(kind === 'speed' ? 'speed' : 'direction'))?.name,
  model: ({ kind }) => chooseModel(kind),
  upload: async ({ name }) => { screen.drive?.(false); await boardWindow(name); return true; },
};
runner.addEventListener('state', drawHead);
runner.addEventListener('message', ({ detail }) => {
  if (detail.type === 'print') code.print(detail.lines);
  else if (detail.type === 'error') showError(detail);
  else if (detail.type === 'again') { toast('그래픽 장치가 멈춰 처음부터 다시 학습합니다.', 6000); code.print(['그래픽 장치가 멈춰 처음부터 다시 학습합니다.']); }
  if (detail.type === 'modelSaved' || (detail.type === 'saved' && detail.folder && !start.kept)) { start.kept = true; store.keepForever(); }
  screen.handle(detail);
});
addEventListener('beforeunload', (e) => { if (runner.state !== 'idle' && work.screen === 'train') e.preventDefault(); });

// ---------------------------------------------------------
// 화면 만들기
// ---------------------------------------------------------
const licenses = () => openDialog('라이선스', '', (body) => body.append(h('p', {}, '이 페이지는 아래 공개 소프트웨어를 사용합니다.'),
  h('div.card.licenses', {}, LICENSES.flatMap(([name, kind, href, use]) => [h('a', { href, target: '_blank', rel: 'noopener' }, name), h('span', {}, kind), h('span.soft', {}, use)])),
  h('p.soft', {}, '사진, 모델, 코드, 설정은 이 브라우저에만 저장되고 인터넷으로 보내지 않습니다.')));

document.getElementById('app').append(
  h('div.left', {},
    h('div.card.menu', {}, h('div.brand', {}, logo, 'AI 자율주행 스튜디오'), h('div.menu-top.stack', {}, row(count, clear), h('div.bar', {}, fill)), list),
    h('div.tools', {}, button('사진 관리', () => photoManager(screen.folder?.name), '', '모은 사진을 보고 지우거나, 파일로 내보내고 가져옵니다.'), button('모델 관리', () => modelManager(), '', '학습한 모델을 내보내고 가져옵니다.'),
      button('펌웨어 업로드', () => boardWindow(), '', '보드에 펌웨어를 올리고 와이파이를 설정합니다.'), button('라이선스', licenses))),
  h('main.right', {}, h('header.card.head', {}, h('div', {}, where, title, text), equal(run, showCode, finish, next)), place));

side('settings');
const last = (() => { try { return localStorage.getItem('ai_driving_last'); } catch { return ''; } })();
await choose(WORKS.some((w) => w.name === last) ? last : WORKS[0].name);

if (!navigator.userAgentData?.brands.some((b) => b.brand === 'Chromium') || navigator.userAgentData.mobile) {
  notice('브라우저 확인', 'PC의 크롬이나 엣지에서 여세요.', '이 브라우저에서는 자동차 연결, 펌웨어 업로드, 학습이 되지 않을 수 있습니다.');
}
window.studio = { runner, link, settings, store, code }; // 개발자 도구에서 살펴볼 때
