// CNN 학습

// ---------------------------------------------------------
// 1. 사진 불러오기
// ---------------------------------------------------------
// 사진을 모델에 넣을 크기로 바꿈. 자율주행에서도 똑같이 사용
function prepare(photo) {
  return shrink(photo, 160, 120);
}

const folder = await photos.choose('direction');
let data = await photos.load(folder, prepare); // 찍은 시간 순서

const names = ['직진', '오른쪽', '왼쪽', '정지'];
const countOf = (list, label) => list.filter((photo) => photo.label === label).length;
const stops = countOf(data, 3);

// 정지는 [정지도 배우기]를 켰을 때만 학습
const ways = cfg.learn_stop ? [0, 1, 2, 3] : [0, 1, 2];

// 사진이 32장보다 적은 방향은 빼고 학습
const few = ways.filter((label) => countOf(data, label) < 32);
data = data.filter((photo) => ways.includes(photo.label) && !few.includes(photo.label));
if (few.length) print(`32장보다 적어 뺀 방향: ${few.map((label) => names[label]).join(', ')}`);

// 빠진 방향이 있으면 화면 위에 알림
const lost = few.filter((label) => label < 3).map((label) => names[label]);
const notes = [];
if (lost.length) notes.push(`${lost.join(', ')} 사진이 32장보다 적어 빼고 학습합니다. 그 방향은 고르지 못하니 사진을 더 모으세요.`);
if (few.includes(3)) notes.push(`정지 사진을 ${32 - stops}장 더 모으세요. 이번에는 정지를 빼고 학습합니다.`);
if (notes.length) screen.warn(notes.join(' '));

// ---------------------------------------------------------
// 2. 학습, 검증, 시험으로 나누기
// ---------------------------------------------------------
// 이어 찍은 사진은 서로 거의 같으므로, 시간 순서대로 50구간으로 나눠 구간째로 떼어 놓음
const train = [], valid = [], test = [];
data.forEach((photo, i) => {
  const part = Math.floor(i * 50 / data.length) % 10;
  if (part < 8) train.push(photo);
  else if (part === 8) valid.push(photo);
  else test.push(photo);
});
print(`학습 ${train.length}장, 검증 ${valid.length}장, 시험 ${test.length}장`);

// 적게 찍은 방향도 똑같이 중요하게 배우도록 비중을 줌 (최대 10)
const counts = names.map((_, label) => countOf(train, label));
const kinds = counts.filter((count) => count > 0).length;
const weights = counts.map((count) => (count ? Math.min(train.length / count / kinds, 10) : 0));
print(`방향별 비중 (직진, 오른쪽, 왼쪽, 정지): ${weights.map((w) => w.toFixed(2)).join(', ')}`);

// ---------------------------------------------------------
// 3. 모델
// ---------------------------------------------------------
const { conv2d, dense, dropout, flatten, rescaling } = tf.layers;
const model = tf.sequential({ layers: [
  rescaling({ scale: 1 / 127.5, offset: -1, inputShape: [120, 160, 3] }), // 0~255를 -1~1로 바꿔 학습을 안정시킴
  conv2d({ filters: 16, kernelSize: 5, strides: 2, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 24, kernelSize: 5, strides: 2, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 32, kernelSize: 5, strides: 2, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 48, kernelSize: 3, padding: 'same', activation: 'relu' }),
  conv2d({ filters: 48, kernelSize: 3, activation: 'relu' }),
  flatten(),
  dense({ units: 100, activation: 'relu' }),
  dropout({ rate: 0.2 }),
  dense({ units: 50, activation: 'relu' }),
  dropout({ rate: 0.2 }),
  dense({ units: 4, activation: 'softmax' }), // 방향 4개의 확률
] });

// ---------------------------------------------------------
// 4. 학습
// ---------------------------------------------------------
const trainer = new Trainer(model, { rate: cfg.cnn_rate, weights });

for (let epoch = 1; epoch <= cfg.cnn_epochs && !controls.finish; epoch++) {
  trainer.rate = cfg.cnn_rate;

  // 섞은 사진을 묶음으로 나눠, 조금씩 옮기고 확대하며 학습
  for (const batch of makeBatches(train, cfg.cnn_batch)) {
    if (controls.finish) break; // [학습 마치기]
    await trainer.step(batch.map((photo) => ({ ...photo, image: moveAndZoom(photo.image) })));
  }

  // 학습하지 않은 사진으로 검증
  const result = await trainer.check(valid);
  screen.epoch(epoch, result);

  if (result.checkScore >= cfg.cnn_target / 100) { print('목표 정확도에 도달했습니다.'); break; }
  if (trainer.waited >= cfg.cnn_patience) { print('더 나아지지 않아 학습을 마칩니다.'); break; }
}

trainer.useBest(); // 검증 정확도가 가장 높았던 때의 모델로

// ---------------------------------------------------------
// 5. 저장과 채점
// ---------------------------------------------------------
await models.save(model, 'CNN');

// 방향마다 따로 채점 (사진이 많은 직진만 잘 맞히는지 확인)
const answers = await trainer.predict(test);
const best = answers.map((answer) => answer.indexOf(Math.max(...answer)));
names.forEach((name, label) => {
  const mine = best.filter((_, i) => test[i].label === label);
  const right = mine.filter((guess) => guess === label);
  if (mine.length) print(`${name}: ${mine.length}장 중 ${Math.round(right.length / mine.length * 100)}% 맞힘`);
});
screen.score(test, answers);
