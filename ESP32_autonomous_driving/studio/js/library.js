// 사진 폴더와 모델: 고르기, 관리, 가져오기, 내보내기
import * as store from './store.js';
import { makeZip, readZip } from './zip.js';
import { fromFile } from './aidr.js';
import { runner } from './runner.js';
import { SCHEMA, MASK_KEYS, cfg, settings, clean } from './settings.js';
import { h, button, link, equal, row, notice, openDialog, toast, download, size, when } from './ui.js';

const { DIRECTIONS, FOLDERS, total } = store;
const KIND = { direction: '방향', speed: '속도·방향' };
const MODEL = { CNN: 'CNN', SPEED: '속도·방향 CNN', ESP32: '단독 주행용 CNN' };
const TRAIN = { CNN: 'CNN 학습', SPEED: '속도·방향 CNN 학습', ESP32: '단독 주행용 CNN 학습' };
const CSV = { direction: '0_road_labels.csv', speed: '0_joystick_labels.csv' };
const FEW = 32; // 이보다 적은 방향은 학습 코드(cnn_training.js)가 뺀다

// 직진·오른쪽·왼쪽은 0장이어도 보인다
const countText = (folder) => (folder.kind === 'speed' ? `${total(folder)}장` : DIRECTIONS.map((n, i) => (folder.counts[i] || i < 3 ? `${n} ${folder.counts[i]}` : '')).filter(Boolean).join(' · '));
// 학습에서 빠질 방향(직진·오른쪽·왼쪽 가운데)
const fewWays = (folder) => (folder?.kind === 'direction' ? [0, 1, 2].filter((i) => folder.counts[i] < FEW).map((i) => DIRECTIONS[i]) : []);

// ---------------------------------------------------------
// 가져오기와 내보내기 (exe와 같은 폴더·파일·CSV)
// ---------------------------------------------------------
async function exportFolder(folder, say) {
  const photos = await store.photoList(folder.name), speed = folder.kind === 'speed', at = `${folder.name}/`;
  const lines = photos.map((p) => (speed ? [p.file, Number(p.steer.toFixed(3)), Number(p.speed.toFixed(3))] : [p.file, p.label]).join(','));
  const files = [
    [at + CSV[folder.kind], `${[speed ? 'file,steer,speed' : 'file,label', ...lines].join('\r\n')}\r\n`],
    [`${at}mask_config.json`, JSON.stringify(folder.mask ?? {})],
    ...photos.map((p) => [at + p.file, p.blob]),
  ];
  const zip = await makeZip(files, (done, all) => say(`내보내는 중 ${done}/${all}`));
  download(zip, `${folder.name}.zip`);
}

// 폴더 하나를 zip으로 내보낸다(사진 모으기를 마친 뒤의 알림에서)
let exporting = false;
export async function exportPhotos(name) {
  if (exporting) return;
  exporting = true;
  try {
    const folder = await store.getFolder(name);
    if (!folder) throw new Error('폴더가 없습니다. [사진 관리]에서 확인하세요.');
    toast('사진을 내보내는 중');
    await exportFolder(folder, () => {});
    toast(`${name} 폴더를 내보냈습니다.`);
  } catch (error) { notice('사진 내보내기', '사진을 내보내지 못했습니다.', error.message); } finally { exporting = false; }
}

// 사진을 모을 때와 지금의 카메라 화면 설정(뒤집기·가리기)이 다르면 알리고 맞출지 묻는다. who: '학습한 사진', '이 폴더의 사진'
// 설치판(board.py view_text)과 같은 말로 보인다
const viewText = (view) => [...MASK_KEYS.filter((k) => k.startsWith('flip') && view[k]).map((k) => SCHEMA[k].label),
  ...MASK_KEYS.filter((k) => !k.startsWith('flip') && view[k]).map((k) => `${SCHEMA[k].label} ${view[k]}`)].join(', ') || '뒤집기·가리기 없음';
export async function matchMask(mask, who) {
  const keys = MASK_KEYS.filter((k) => mask && k in mask && clean(k, mask[k]) !== cfg[k]);
  if (!keys.length) return;
  const saved = { ...settings.mask(), ...Object.fromEntries(MASK_KEYS.filter((k) => k in mask).map((k) => [k, clean(k, mask[k])])) };
  const yes = await notice('카메라 화면 설정', `${who}과 지금의 카메라 화면 설정이 다릅니다.`,
    `${who}: ${viewText(saved)}\n지금 설정: ${viewText(settings.mask())}\n설정이 다르면 모델이 길을 잘 찾지 못합니다.`, `${who}과 같게`, false, '지금 설정으로');
  if (yes) { settings.update(saved); toast('카메라 화면 설정을 맞췄습니다.'); }
}

function parseCsv(text) {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean).map((line) => line.split(',').map((v) => v.trim().replace(/^"|"$/g, '')));
  const head = lines.shift() ?? [], place = (name) => head.indexOf(name);
  return { lines, place };
}

// files: [{ path, open() }]. 사진이 든 폴더를 찾아 새 폴더로 저장한다
async function importFolder(files, fallback, say) {
  files = files.map((f) => ({ ...f, path: f.path.replace(/^\/+/, '') }));
  const roots = new Map();
  for (const { path } of files) {
    const found = /^(.*?\/)?(?:0_(?:road|joystick)_labels\.csv|(_[0-4]_(?:forward|right|left|stop|backward))\/[^/]+)$/i.exec(path);
    if (found) roots.set(found[1] ?? '', (roots.get(found[1] ?? '') ?? 0) + 1);
  }
  if (!roots.size) throw new Error('방향별 폴더(_0_forward 등)나 CSV 파일이 없습니다. 사진 모으기로 만든 폴더를 고르세요.');
  const made = [];
  for (const root of [...roots.keys()].sort((a, b) => a.length - b.length)) {
    if (made.some((m) => root !== m.root && root.startsWith(m.root) && m.root)) continue; // 이미 가져온 폴더의 안쪽
    const mine = files.filter((f) => f.path.startsWith(root)).map((f) => ({ ...f, name: f.path.slice(root.length) }));
    const byName = new Map(mine.map((f) => [f.name, f])), speed = byName.has(CSV.speed), kind = speed ? 'speed' : 'direction';
    const values = new Map(), csv = byName.get(CSV[kind]);
    if (csv) {
      const { lines, place } = parseCsv(await (await csv.open()).text()), file = place('file');
      for (const v of lines) {
        const name = v[file]?.replaceAll('\\', '/');
        if (!name) continue;
        if (speed) {
          const steer = Number(v[place('steer')]), go = Number(v[place('speed')]);
          if (Math.abs(steer) <= 1 && go >= 0 && go <= 1) values.set(name, { steer, speed: go });
        } else if (/^[0-4]$/.test(v[place('label')])) values.set(name, { label: Number(v[place('label')]) });
      }
    }
    const items = [];
    for (const f of mine) {
      if (!/\.(png|jpe?g)$/i.test(f.name)) continue;
      let value = values.get(f.name);
      if (!value && speed) { // CSV에 없으면 사진 이름에 든 값으로
        const m = /_x([+-]\d{3})_y([+-]\d{3})\.png$/.exec(f.name);
        if (m) value = { steer: Number(m[1]) / 100, speed: Number(m[2]) / 100 };
      } else if (!value) {
        const label = FOLDERS.findIndex((name) => f.name.toLowerCase().includes(name));
        if (label >= 0) value = { label };
      }
      if (value) items.push({ f, value });
    }
    if (!items.length) continue;
    let mask = null;
    try { mask = JSON.parse(await (await byName.get('mask_config.json')?.open())?.text()); } catch { /* 없거나 깨짐 */ }
    const folder = await store.newFolder(kind, mask, root.split('/').filter(Boolean).at(-1) || fallback);
    try {
      for (let i = 0; i < items.length; i += 40) {
        const part = await Promise.all(items.slice(i, i + 40).map(async ({ f, value }) => ({ file: f.name, blob: new Blob([await (await f.open()).arrayBuffer()], { type: /png$/i.test(f.name) ? 'image/png' : 'image/jpeg' }), ...value })));
        await store.addPhotos(folder.name, part);
        say(`가져오는 중 ${Math.min(i + 40, items.length)}/${items.length}`);
      }
    } catch (error) { // 반쯤 들어온 폴더는 남기지 않는다
      await store.removeFolder(folder.name).catch(() => {});
      throw error;
    }
    made.push({ root, name: folder.name, count: items.length });
  }
  if (!made.length) throw new Error('방향이나 속도를 알 수 있는 사진이 없습니다.');
  return made;
}

// 「폴더 가져오기」와 「zip 가져오기」 단추. done(새 폴더 이름)
let importing = false; // 가져오는 동안에는 창을 닫지 않는다
const closable = () => { if (importing) toast('파일을 가져오는 중입니다. 끝난 뒤 닫으세요.'); return !importing; };

function importButtons(say, done) {
  const work = async (job) => {
    if (importing) return;
    importing = true;
    try {
      say('파일을 확인하는 중');
      const made = await job();
      store.keepForever();
      toast(`사진 ${made.reduce((n, m) => n + m.count, 0)}장을 가져왔습니다.`);
      say('');
      await done(made[0].name);
    } catch (error) { say(error.message, true); } finally { importing = false; }
  };
  const folder = h('input', { type: 'file', webkitdirectory: true, multiple: true, hidden: true, 'data-import': 'folder', onchange: () => {
    const list = [...folder.files];
    folder.value = '';
    if (list.length) work(() => importFolder(list.map((f) => ({ path: f.webkitRelativePath || f.name, open: async () => f })), '가져온 사진', say));
  } });
  const zip = h('input', { type: 'file', accept: '.zip', hidden: true, 'data-import': 'zip', onchange: () => {
    const file = zip.files[0];
    zip.value = '';
    if (file) work(async () => importFolder(await readZip(file), file.name.replace(/\.zip$/i, ''), say));
  } });
  return [folder, zip, equal(button('폴더 가져오기', () => folder.click(), '', 'PC에 있는 사진 폴더를 가져옵니다. 스튜디오 프로그램에서 모은 폴더도 됩니다.'), button('zip 가져오기', () => zip.click()))];
}

const sayIn = (node) => (text, bad = false) => { node.textContent = text; node.className = bad ? 'warn grow' : 'soft grow'; };

// 목록에서 하나 고르기. 두 번 누르면 바로 정한다
function pickList(items, draw, choose) {
  const node = h('div.card.list', { role: 'listbox', tabIndex: -1 });
  const select = (i) => { node.chosen = items[i]; [...node.children].forEach((c, k) => c.setAttribute('aria-selected', String(k === i))); };
  items.forEach((item, i) => node.append(h('button.item', { type: 'button', role: 'option', onclick: () => { select(i); node.dispatchEvent(new Event('pick')); }, ondblclick: () => choose?.(item) }, draw(item))));
  if (items.length) select(0);
  node.select = (test) => { const i = items.findIndex(test); if (i >= 0) select(i); };
  return node;
}

const folderLine = (f) => [h('span.grow', {}, h('b.cut', {}, f.name), h('small', {}, `${countText(f)}`)), h('small', {}, when(f.changed)), h('span.tag', {}, KIND[f.kind])];

// ---------------------------------------------------------
// 학습할 폴더, 이어서 모을 폴더 고르기
// ---------------------------------------------------------
export async function chooseFolder(kind, resume = false) {
  const title = resume ? '이어서 모을 폴더' : kind === 'speed' ? '학습할 속도·방향 사진 폴더' : '학습할 사진 폴더';
  return openDialog(title, '', (body, footer, close) => {
    const note = h('span.soft.grow'), say = sayIn(note), place = h('div.stack'), ok = button(resume ? '이어서 모으기' : '학습 시작', () => close(place.list?.chosen), 'main');
    const warn = () => { // 학습에서 빠질 방향이 있으면 알린다
      const few = resume ? [] : fewWays(place.list?.chosen);
      say(few.length ? `${few.join('·')} 사진이 ${FEW}장보다 적어 학습에서 빠집니다. 세 방향을 고루 모으세요.` : '', few.length > 0);
    };
    const show = async (chosen) => {
      const list = (await store.folderList()).filter((f) => f.kind === kind && (resume || total(f)));
      place.replaceChildren();
      if (list.length) {
        place.list = pickList(list, folderLine, close);
        if (chosen) place.list.select((f) => f.name === chosen);
        place.list.addEventListener('pick', warn);
        place.append(place.list);
        warn();
      } else {
        place.list = null;
        place.append(h('div.card.empty', {}, resume ? '모아 둔 폴더가 없습니다.' : `${KIND[kind]} 학습용 사진이 없습니다.\n2단계 「사진 모으기」에서 모으거나, 전에 모은 폴더를 가져오세요.`));
      }
      ok.disabled = !list.length;
    };
    body.append(place, row(...importButtons(say, show), note));
    const pair = equal(button('취소', () => { if (closable()) close(); }), ok);
    pair.classList.add('push');
    footer.append(pair);
    show().catch((e) => say(e.message, true));
  }, { closable });
}

// ---------------------------------------------------------
// 사진 관리
// ---------------------------------------------------------
const PAGE = 120;
export function photoManager(opened) {
  let folders = [], folder = null, photos = [], label = -1, page = 0, urls = [], chosen = new Set(), anchor = -1, busy = false;
  return openDialog('사진 관리', 'large', (body, footer, close, dialog) => {
    const note = h('span.soft.grow'), say = sayIn(note), list = h('div.list'), head = h('div.photos-head'), thumbs = h('div.thumbs'), foot = h('div.photos-foot'), left = h('span.soft');
    const free = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
    dialog.addEventListener('close', free);
    const guard = async (job) => { // 한 번에 한 가지 일만
      if (busy) return;
      busy = true;
      dialog.style.cursor = 'progress';
      try { await job(); } catch (error) { say(error.message, true); } finally { busy = false; dialog.style.cursor = ''; }
    };
    const inUse = () => runner.state !== 'idle' && runner.folder === folder?.name;

    const showSpace = async () => { const s = await store.space(); left.textContent = s ? `사용 ${size(s.used)} / 남은 공간 ${size(s.free)}` : ''; };
    const showFolders = async (name = folder?.name) => {
      folders = await store.folderList();
      list.replaceChildren(...folders.map((f) => h('button.item', { type: 'button', 'aria-selected': String(f.name === name), onclick: () => guard(() => open(f.name)) },
        h('span.grow', {}, h('b', {}, f.name), h('small', {}, `${KIND[f.kind]} · ${total(f)}장 · ${when(f.changed)}`)))));
      if (!folders.length) list.append(h('div.empty', {}, '모은 사진이 없습니다.'));
      showSpace();
    };
    const open = async (name) => {
      folder = name ? await store.getFolder(name) : null;
      photos = folder ? await store.photoList(folder.name) : [];
      [label, page, anchor] = [-1, 0, -1];
      chosen.clear();
      for (const item of list.children) item.setAttribute('aria-selected', String(item.querySelector('b')?.textContent === name));
      draw();
    };
    const view = () => (label < 0 ? photos : photos.filter((p) => p.label === label));
    const draw = () => {
      free();
      head.replaceChildren();
      thumbs.replaceChildren();
      foot.replaceChildren();
      if (!folder) {
        thumbs.append(h('div.empty', { style: 'grid-column: 1 / -1' }, folders.length ? '왼쪽에서 폴더를 고르세요.' : '2단계 「사진 모으기」에서 모으거나, 전에 모은 폴더를 가져오세요.'));
        return;
      }
      head.append(row(h('b.headline.grow.cut', {}, folder.name), equal(
        button('zip 내보내기', () => guard(async () => { await exportFolder(folder, say); say('내보내기 완료. 압축을 풀면 스튜디오 프로그램에서도 쓸 수 있습니다.'); })),
        button('폴더 지우기', () => guard(async () => {
          if (inUse()) { say('지금 사진을 저장하고 있는 폴더입니다. 실습을 멈춘 뒤 지우세요.', true); return; }
          if (!(await notice('폴더 지우기', `${folder.name} 폴더를 지울까요?`, `사진 ${photos.length}장이 사라지고 되돌릴 수 없습니다. 필요하면 먼저 내보내세요.`, '지우기', true))) return;
          await store.removeFolder(folder.name);
          if (runner.folder === folder.name) runner.useFolder(null);
          toast('폴더를 지웠습니다.');
          await open(null);
          await showFolders();
        }), 'danger'))));
      if (folder.kind === 'direction') {
        const tab = (n, text) => h('button', { type: 'button', 'aria-selected': String(n === label), onclick: () => { [label, page, anchor] = [n, 0, -1]; draw(); } }, text);
        head.append(h('div.tabs', {}, tab(-1, `전체 ${photos.length}`), DIRECTIONS.map((name, i) => tab(i, `${name} ${folder.counts[i]}`))));
      }
      const now = view(), pages = Math.max(Math.ceil(now.length / PAGE), 1), from = page * PAGE;
      const buttons = now.slice(from, from + PAGE).map((photo, i) => {
        const url = URL.createObjectURL(photo.blob);
        urls.push(url);
        return h('button.thumb', { type: 'button', 'aria-pressed': String(chosen.has(photo.file)), title: photo.file, onclick: (e) => { pick(from + i, e.shiftKey); mark(); } },
          h('img', { src: url, loading: 'lazy', alt: '' }), h('small', {}, photo.label === undefined ? `꺾기 ${Math.round(photo.steer * 100)}  속도 ${Math.round(photo.speed * 100)}` : DIRECTIONS[photo.label]));
      });
      const pick = (at, range) => {
        if (range && anchor >= 0) for (let i = Math.min(anchor, at); i <= Math.max(anchor, at); i++) chosen.add(now[i].file);
        else if (!chosen.delete(now[at].file)) chosen.add(now[at].file);
        anchor = at;
      };
      const erase = button('사진 지우기', () => guard(async () => {
        const files = [...chosen];
        if (!(await notice('사진 지우기', `고른 사진 ${files.length}장을 지울까요?`, '되돌릴 수 없습니다.', '지우기', true))) return;
        const keep = [label, page];
        await store.removePhotos(folder.name, files);
        toast(`사진 ${files.length}장을 지웠습니다.`);
        await open(folder.name);
        [label, page] = [keep[0], Math.min(keep[1], Math.max(Math.ceil((keep[0] < 0 ? photos.length : folder.counts[keep[0]]) / PAGE) - 1, 0))];
        draw();
        await showFolders();
      }), 'stop');
      const none = link('고르기 취소', () => { chosen.clear(); mark(); });
      const guide = h('span.soft.grow');
      const mark = () => {
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(chosen.has(now[from + i].file))));
        erase.textContent = '사진 지우기';
        erase.disabled = none.disabled = !chosen.size;
        guide.textContent = chosen.size ? `${chosen.size}장을 골랐습니다.` : '잘못 찍힌 사진을 누르세요. Shift와 함께 누르면 사이의 사진도 고릅니다.';
      };
      mark();
      thumbs.append(...buttons);
      if (!now.length) thumbs.append(h('div.empty', { style: 'grid-column: 1 / -1' }, '사진이 없습니다.'));
      thumbs.scrollTop = 0;
      foot.append(guide, none, erase);
      if (pages > 1) {
        const go = (n) => { page = n; draw(); }, before = button('이전', () => go(page - 1)), after = button('다음', () => go(page + 1));
        before.disabled = page === 0;
        after.disabled = page === pages - 1;
        foot.append(equal(before, after), h('span.soft', {}, `${page + 1} / ${pages}`));
      }
    };
    body.append(h('div.album', {}, h('div.card', {}, list), h('div.card', {}, head, thumbs, foot)));
    footer.append(...importButtons(say, async (name) => { await showFolders(name); await open(name); }), note, left);
    guard(async () => { await showFolders(opened); await open(opened ?? folders[0]?.name); });
  }, { closable });
}

// ---------------------------------------------------------
// 모델
// ---------------------------------------------------------
const tfjsFiles = (m) => [
  ['model.json', JSON.stringify({ format: 'layers-model', generatedBy: 'AI 자율주행 스튜디오', modelTopology: m.topology, weightsManifest: [{ paths: ['weights.bin'], weights: m.specs }] })],
  ['weights.bin', m.weights], ['info.json', JSON.stringify({ kind: m.kind, created: m.created, ...m.info })]]; // info: 학습한 폴더, 카메라 화면 설정, 배운 방향

export async function exportModel(name) {
  try {
    const model = await store.getModel(name);
    if (model.kind === 'ESP32') download(new Blob([model.weights]), `${name}.bin`);
    else download(await makeZip(tfjsFiles(model)), `${name}.zip`);
    toast(`${name} 파일을 내보냈습니다.`);
  } catch (error) { notice('모델 내보내기', '모델을 내보내지 못했습니다.', error.message); }
}

async function importModel(file) {
  const name = file.name.replace(/\.(bin|zip)$/i, '');
  if (/\.bin$/i.test(file.name)) {
    const weights = await file.arrayBuffer();
    fromFile(weights);
    return store.saveModel('ESP32', { weights }, {}, name);
  }
  if (!/\.zip$/i.test(file.name)) throw new Error('내보낸 모델 파일(.zip, .bin)을 고르세요.');
  const files = new Map((await readZip(file)).map((f) => [f.path.split('/').at(-1), f])), text = async (key) => JSON.parse(await (await files.get(key).open()).text());
  if (!files.has('model.json') || !files.has('weights.bin')) throw new Error('모델 파일이 아닙니다. [모델 관리]에서 내보낸 zip을 고르세요.');
  const main = await text('model.json'), info = files.has('info.json') ? await text('info.json') : {}, kind = info.kind ?? '';
  const specs = main.weightsManifest?.flatMap((m) => m.weights) ?? [], weights = await (await files.get('weights.bin').open()).arrayBuffer();
  const need = specs.reduce((sum, w) => sum + w.shape.reduce((a, b) => a * b, 1) * 4, 0);
  if (!(kind in MODEL) || kind === 'ESP32' || !main.modelTopology || need !== weights.byteLength) throw new Error('모델 파일이 손상되었거나 이 실습의 모델이 아닙니다.');
  const mask = info.mask && typeof info.mask === 'object' ? Object.fromEntries(MASK_KEYS.filter((k) => k in info.mask).map((k) => [k, clean(k, info.mask[k])])) : null;
  const ways = Array.isArray(info.ways) && info.ways.length === 4 && info.ways.every((w) => typeof w === 'boolean') ? info.ways : null; // 배운 방향
  return store.saveModel(kind, { topology: main.modelTopology, specs, weights }, { ...(mask && { mask, folder: String(info.folder ?? '') }), ...(ways && { ways }) }, name);
}

function importModelButton(say, done) {
  const pick = h('input', { type: 'file', accept: '.zip,.bin', hidden: true, 'data-import': 'model', onchange: async () => {
    const file = pick.files[0];
    pick.value = '';
    if (!file) return;
    try { const model = await importModel(file); say(''); toast('모델을 가져왔습니다.'); done(model); } catch (error) { say(error.message, true); }
  } });
  return [pick, button('모델 가져오기', () => pick.click(), '', '내보낸 모델 파일을 엽니다. 단독 주행용은 스튜디오 프로그램의 .bin 파일도 됩니다.')];
}

const modelLine = (m) => [h('span.grow', {}, h('b', {}, m.name), h('small', {}, `${when(m.created)} · ${size(m.size)}`)), h('span.tag', {}, MODEL[m.kind])];

export async function chooseModel(kind) {
  const chosen = await openDialog(`${MODEL[kind]} 모델 선택`, '', (body, footer, close) => {
    const note = h('span.soft.grow'), say = sayIn(note), place = h('div.stack'), ok = button('모델 선택', () => close(place.list?.chosen), 'main');
    const show = async (made) => {
      const list = (await store.modelList()).filter((m) => m.kind === kind);
      if (made && made.kind !== kind) say(`${MODEL[made.kind]} 모델입니다. 이 실습에는 ${MODEL[kind]} 모델이 필요합니다.`, true);
      place.list = list.length ? pickList(list, modelLine, close) : null;
      if (made) place.list?.select((m) => m.name === made.name);
      place.replaceChildren(place.list ?? h('div.card.empty', {}, `사용할 수 있는 모델이 없습니다.\n3단계 「${TRAIN[kind]}」을 먼저 하거나, 내보낸 모델을 가져오세요.`));
      ok.disabled = !list.length;
    };
    body.append(h('p.soft', {}, '최근에 학습한 모델부터 표시됩니다.'), place, row(...importModelButton(say, show), note));
    const pair = equal(button('취소', () => close()), ok);
    pair.classList.add('push');
    footer.append(pair);
    show().catch((e) => say(e.message, true));
  });
  return chosen?.name;
}

export const modelManager = () => openDialog('모델 관리', '', (body, footer) => {
  const note = h('span.soft.grow'), say = sayIn(note), place = h('div.stack');
  const show = async (made) => {
    const list = await store.modelList();
    if (!list.length) { place.replaceChildren(h('div.card.empty', {}, '학습한 모델이 없습니다.\n3단계 「학습하기」에서 만드세요.')); return; }
    const rows = pickList(list, modelLine);
    if (made) rows.select((m) => m.name === made.name);
    place.replaceChildren(rows, equal(button('내보내기', () => exportModel(rows.chosen.name)), button('지우기', async () => {
      const { name } = rows.chosen;
      if (!(await notice('모델 지우기', `${name} 모델을 지울까요?`, '되돌릴 수 없습니다. 필요하면 먼저 내보내세요.', '지우기', true))) return;
      await store.removeModel(name).catch((e) => say(e.message, true));
      show();
    }, 'danger')));
  };
  body.append(place);
  footer.append(...importModelButton(say, show), note);
  show().catch((e) => say(e.message, true));
});
