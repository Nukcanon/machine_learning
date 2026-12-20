// CNN 주행

// ---------------------------------------------------------
// 1. 모델
// ---------------------------------------------------------
const model = await models.choose('CNN');

// ---------------------------------------------------------
// 2. 사진 맞추기
// ---------------------------------------------------------
// 카메라 화면 맞추기
function adjust(photo) {
  if (cfg.flip_h) photo = flipLeftRight(photo);
  if (cfg.flip_v) photo = flipUpDown(photo);
  return cover(photo, cfg.top, cfg.bottom, cfg.left, cfg.right);
}

// 사진을 모델에 넣을 크기로 바꿈. 학습할 때와 똑같이
function prepare(photo) {
  return shrink(photo, 160, 120);
}

// ---------------------------------------------------------
// 3. 판단하기
// ---------------------------------------------------------
const commands = ['fwd', 'right', 'left', 'stop'];

async function judge(photo) {
  const start = performance.now();
  const answer = await predict(model, prepare(photo)); // 방향마다의 확률
  const best = answer.indexOf(Math.max(...answer));
  screen.result(answer, performance.now() - start);

  if (controls.driving && answer[best] * 100 >= cfg.min_confidence) car.send(commands[best]);
  else car.send('stop');
}

// ---------------------------------------------------------
// 4. 자율주행
// ---------------------------------------------------------
await car.connect();

while (true) {
  const photo = adjust(await car.photo()); // 가장 최근 사진 한 장
  screen.show(photo);
  await judge(photo);
}
