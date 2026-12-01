// Parent screen: nickname, height, distances, stage locks, weakness summary, export.
// All saving goes through store.saveSettings (it validates and returns a Korean error message).

import { setLock, isOpen, ALL_STAGES } from '../progress.js';
import { confusionLines, drillTrendLines } from '../store.js';
import { stageLabel } from './menu.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const DISTANCE_FIELDS = [['ext', '익스텐션'], ['lunge', '런지'], ['adv1', '전진1+런지'], ['adv2', '전진2+런지']];

export function localDateISO(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Download the markdown export as YYYY-MM-DD-distance-game.md via a Blob link. */
export function downloadExport(store) {
  const date = localDateISO();
  const url = URL.createObjectURL(new Blob([store.exportMarkdown(date)], { type: 'text/markdown;charset=utf-8' }));
  const a = el('a');
  a.href = url;
  a.download = `${date}-distance-game.md`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createParent({ root, store, onClose }) {
  let draft = null; // settings copy: carries the unlocked/parentLocks the toggles edit

  function field(label, input, unit) {
    const row = el('label', 'field');
    row.append(el('span', null, label), input);
    if (unit) row.append(el('em', null, unit));
    return row;
  }
  const numInput = (id, value) => {
    const i = el('input');
    i.type = 'number'; i.inputMode = 'numeric'; i.id = id; i.value = value;
    return i;
  };

  function open() {
    draft = store.loadSettings();
    const nick = el('input');
    nick.type = 'text'; nick.maxLength = 12; nick.value = draft.nickname; nick.id = 'p-nickname';
    const height = numInput('p-height', draft.height);
    const dist = Object.fromEntries(DISTANCE_FIELDS.map(([k]) => [k, numInput(`p-${k}`, draft.distances[k])]));

    const error = el('p', 'error');
    error.id = 'parent-error';
    error.setAttribute('role', 'alert');
    const ok = el('p', 'ok');

    const locks = el('div', 'locks');
    const renderLocks = () => {
      locks.replaceChildren();
      for (const stage of ALL_STAGES.filter((n) => n !== 1)) {
        const open = isOpen(draft, stage);
        const b = el('button', open ? 'toggle on' : 'toggle', `${stage}단계 ${stageLabel(stage)}: ${open ? '열림' : '잠김'}`);
        b.type = 'button';
        b.addEventListener('click', () => { draft = setLock(draft, stage, open); renderLocks(); });
        locks.append(b);
      }
    };
    renderLocks();

    const weak = el('pre', 'weak', confusionLines(store.results(), draft.distances).join('\n'));

    const trend = el('pre', 'weak', drillTrendLines(store.results()).join('\n'));

    const save = el('button', 'primary', '저장');
    save.type = 'button';
    save.id = 'parent-save';
    save.addEventListener('click', () => {
      const num = (i) => (i.value.trim() === '' ? NaN : Number(i.value));
      const res = store.saveSettings({
        ...draft,
        nickname: nick.value,
        height: num(height),
        distances: Object.fromEntries(DISTANCE_FIELDS.map(([k]) => [k, num(dist[k])])),
      });
      ok.textContent = '';
      if (!res.ok) { error.textContent = res.error; return; } // stored values stay as they were
      error.textContent = '';
      draft = store.loadSettings();
      ok.textContent = '저장했어요. 다음 판부터 적용돼요.';
    });
    const exp = el('button', null, '기록 내보내기');
    exp.type = 'button';
    exp.addEventListener('click', () => downloadExport(store));
    const close = el('button', null, '닫기');
    close.type = 'button';
    close.addEventListener('click', onClose);

    const distGrid = el('div', 'grid2');
    distGrid.append(...DISTANCE_FIELDS.map(([k, label]) => field(label, dist[k])));
    const row = el('div', 'row');
    row.append(save, exp, close);
    const card = el('div', 'card');
    card.append(
      el('h2', null, '부모 설정'),
      error, ok,
      field('닉네임', nick),
      field('키', height, 'cm'),
      el('h3', null, '거리 (cm)'),
      distGrid,
      el('h3', null, '스테이지 열기/잠그기 (1단계는 항상 열려 있어요)'),
      locks,
      el('h3', null, '약점 요약'),
      weak,
      el('h3', null, '막고 찌르기 연결 시간'),
      trend,
      row,
    );
    root.replaceChildren(card);
    root.hidden = false;
  }

  return { open, close: () => { root.hidden = true; } };
}
