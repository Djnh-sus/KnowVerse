/**
 * js/lite/lite-home.js
 * Render màn Home của Giao diện Nhẹ (#liteHomeStage):
 * - Banner KnowVerse căn giữa đúng tỉ lệ gốc (h1 + phụ đề + gạch chia 48px × 1.5px).
 * - Lưới thẻ môn học đứng cao chuẩn gốc (vòng tròn icon 78px + tên môn đầy đủ + vòng tròn mũi tên 48px),
 *   không watermark / vòng quỹ đạo rối mắt, dữ liệu 100% từ StudyData.SUBJECTS.
 * - Khi không có môn nào: chữ căn giữa sạch không khung viền thừa.
 */
(function (global) {
  'use strict';

  const st = () => global.LiteState;
  const sd = () => global.StudyData || {};
  const ui = () => global.LiteIcons?.ui || {};

  function buildHomeBanner() {
    const banner = document.createElement('div');
    banner.className = 'lite-home-banner';

    const title = document.createElement('h1');
    title.className = 'lite-home-title';
    title.textContent = 'KnowVerse';

    const info = document.createElement('p');
    info.className = 'lite-home-info';
    info.textContent = 'Lý thuyết · Luyện tập · Tóm tắt và công thức';

    const divider = document.createElement('span');
    divider.className = 'lite-home-divider';
    divider.setAttribute('aria-hidden', 'true');

    banner.append(title, info, divider);
    return banner;
  }

  function createSubjectCard(name, info, onSelect, isBusyFn) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'lite-subject-card';
    card.dataset.subject = name;
    card.setAttribute('aria-label', `Mở môn ${info?.fullName || name}`);
    global.LiteTheme?.applyCardVars?.(card, name);

    const iconBox = document.createElement('span');
    iconBox.className = 'lite-subject-icon';
    iconBox.setAttribute('aria-hidden', 'true');
    iconBox.innerHTML = global.LiteIcons?.subjectFor?.(name, info) || '';

    const title = document.createElement('h2');
    title.className = 'lite-subject-name';
    title.textContent = info?.fullName || name;

    const arrow = document.createElement('span');
    arrow.className = 'lite-subject-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML = ui().arrow || '';

    card.append(iconBox, title, arrow);

    global.LiteMotionFX?.bindSubjectCardHover?.(card, iconBox, arrow, isBusyFn);
    card.addEventListener('click', () => {
      onSelect?.(name, card);
    });
    return card;
  }

  function createEmptyNotice() {
    const loaded = Boolean(sd().__kvSubjectsLoaded);
    const empty = document.createElement('div');
    empty.className = 'lite-subjects-empty';
    if (!loaded) return empty;

    const strong = document.createElement('strong');
    strong.textContent = 'Chưa có môn học nào trong phạm vi này';

    const span = document.createElement('span');
    span.textContent = 'Hãy chuyển sang Khối / Trường / Lớp khác hoặc thêm môn mới trong trang Quản lý.';

    empty.append(strong, span);
    return empty;
  }

  function render(onSelectSubject, isBusyFn) {
    const stage = st().qs('#liteHomeStage');
    if (!stage) return;

    const subjects = sd().SUBJECTS || {};
    const names = Object.keys(subjects);

    const row = document.createElement('div');
    row.className = 'lite-subjects-row';
    row.setAttribute('aria-label', 'Các môn học');
    row.style.setProperty('--lite-subject-cols', String(st().computeSubjectGridCols(names.length)));

    if (!names.length) {
      row.classList.add('is-empty');
      row.appendChild(createEmptyNotice());
    } else {
      names.forEach((name) => {
        row.appendChild(createSubjectCard(name, subjects[name], onSelectSubject, isBusyFn));
      });
    }

    stage.replaceChildren(buildHomeBanner(), row);
  }

  function getHomeCard(subjectName) {
    const stage = st().qs('#liteHomeStage');
    if (!stage || !subjectName) return null;
    return st().qsa('.lite-subject-card', stage).find((c) => c.dataset.subject === subjectName) || null;
  }

  function refreshCardsInPlace() {
    const stage = st().qs('#liteHomeStage');
    if (!stage) return;
    const subjects = sd().SUBJECTS || {};

    st().qsa('.lite-subject-card', stage).forEach((card) => {
      const name = card.dataset.subject;
      const info = name ? subjects[name] : null;
      if (!info) return;
      global.LiteTheme?.applyCardVars?.(card, name);
      card.setAttribute('aria-label', info.fullName || name);
      const titleEl = st().qs('.lite-subject-name', card);
      if (titleEl) titleEl.textContent = info.fullName || name;
      const iconEl = st().qs('.lite-subject-icon', card);
      if (iconEl) iconEl.innerHTML = global.LiteIcons?.subjectFor?.(name, info) || '';
    });
  }

  global.LiteHome = {
    render,
    getHomeCard,
    refreshCardsInPlace,
  };
})(window);
