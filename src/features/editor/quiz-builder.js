// src/features/editor/quiz-builder.js — Facade bộ soạn câu hỏi trắc nghiệm (mcq / tf / short) giữ cố định question_key.
import { createSlidingTabs } from '../../ui/select.js';
import { hasQuestionContent } from './quiz-preview-card.js';
import { h, clearEl } from '../../ui/dom.js';
import {
  createEmptyQuestion,
  normalizeIncomingQuestion,
  createQuestionPayloadBuilder,
} from './quiz-builder/question-model.js';
import { mountPreviewQuestionCard, getCardErrorBadgeText } from './quiz-builder/question-card-preview.js';
import { mountEditableQuestionCard } from './quiz-builder/question-card-edit.js';

export { createEmptyQuestion, normalizeIncomingQuestion };

const EMIT_DEBOUNCE_MS = 180;

export function mountQuizBuilder(hostEl, { initialQuestions = [], onChange = null } = {}) {
  const questions =
    Array.isArray(initialQuestions) && initialQuestions.length
      ? initialQuestions.map((q, i) => normalizeIncomingQuestion(q, i))
      : [createEmptyQuestion('mcq')];

  let invalidKeys = new Set();
  let viewMode = 'preview';
  const editingKeys = new Set();
  for (const q of questions) {
    if (!hasQuestionContent(q)) editingKeys.add(q.question_key);
  }

  let emitTimer = 0;
  let hasPendingEmit = false;
  const buildPayload = createQuestionPayloadBuilder();

  function cancelPendingEmit() {
    if (emitTimer) {
      clearTimeout(emitTimer);
      emitTimer = 0;
    }
    hasPendingEmit = false;
  }

  function emitChangeNow() {
    cancelPendingEmit();
    onChange?.(buildPayload(questions));
  }

  function flushEmitChange() {
    if (!hasPendingEmit) return;
    cancelPendingEmit();
    onChange?.(buildPayload(questions));
  }

  function scheduleEmitChange() {
    hasPendingEmit = true;
    if (emitTimer) clearTimeout(emitTimer);
    emitTimer = setTimeout(() => {
      emitTimer = 0;
      if (!hasPendingEmit) return;
      hasPendingEmit = false;
      onChange?.(buildPayload(questions));
    }, EMIT_DEBOUNCE_MS);
  }

  function getQuestions() {
    const payload = buildPayload(questions);
    if (hasPendingEmit) {
      cancelPendingEmit();
      onChange?.(payload);
    }
    return payload;
  }

  const addQuestionAndEdit = (qtype) => {
    if (questions.length >= 200) return;
    const fresh = createEmptyQuestion(qtype);
    questions.push(fresh);
    editingKeys.add(fresh.question_key);
    renderList();
    emitChangeNow();
    listScrollWrap.scrollTop = listScrollWrap.scrollHeight;
  };

  const modeTabs = createSlidingTabs({
    items: [
      { key: 'preview', label: 'Xem trước' },
      { key: 'edit', label: 'Chỉnh sửa' },
    ],
    activeKey: viewMode,
    ariaLabel: 'Chế độ hiển thị bộ câu hỏi',
    onChange: (nextKey) => {
      flushEmitChange();
      viewMode = nextKey === 'edit' ? 'edit' : 'preview';
      if (viewMode === 'preview') editingKeys.clear();
      renderList();
    },
  });

  const countMetaEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
  const toolbar = h(
    'div',
    { className: 'kv-lesson-toolbar kv-quiz-builder-toolbar' },
    h(
      'div',
      { className: 'kv-pill-row' },
      h(
        'button',
        { type: 'button', className: 'kv-app-btn is-primary is-sm', onClick: () => addQuestionAndEdit('mcq') },
        '+ Trắc nghiệm'
      ),
      h(
        'button',
        { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => addQuestionAndEdit('tf') },
        '+ Đúng / Sai'
      ),
      h(
        'button',
        { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => addQuestionAndEdit('short') },
        '+ Trả lời ngắn'
      )
    ),
    h('div', { className: 'kv-pill-row kv-quiz-builder-mode-right' }, countMetaEl, modeTabs.element)
  );

  const listWrap = h('div', { className: 'kv-app-stack kv-quiz-builder-list' });
  const listScrollWrap = h('div', { className: 'kv-quiz-builder-scroll', 'data-lenis-prevent': '' }, listWrap);
  const cardCleanups = new Map();
  clearEl(hostEl);
  hostEl.append(toolbar, listScrollWrap);

  function cleanupCard(cardEl) {
    const fns = cardCleanups.get(cardEl);
    if (fns) {
      fns.splice(0).forEach((fn) => fn());
      cardCleanups.delete(cardEl);
    }
  }

  function cleanupAllCards() {
    for (const fns of cardCleanups.values()) {
      fns.splice(0).forEach((fn) => fn());
    }
    cardCleanups.clear();
  }

  const moveQuestionUp = (idx) => {
    if (idx <= 0) return;
    [questions[idx - 1], questions[idx]] = [questions[idx], questions[idx - 1]];
    renderList();
    emitChangeNow();
  };

  const moveQuestionDown = (idx) => {
    if (idx >= questions.length - 1) return;
    [questions[idx + 1], questions[idx]] = [questions[idx], questions[idx + 1]];
    renderList();
    emitChangeNow();
  };

  const deleteQuestion = (idx) => {
    editingKeys.delete(questions[idx]?.question_key);
    questions.splice(idx, 1);
    renderList();
    emitChangeNow();
  };

  function buildQuestionCard(q, idx) {
    const isBad = invalidKeys.has(q.question_key);
    const isEditing = viewMode === 'edit' || editingKeys.has(q.question_key);
    const card = h('div', {
      className: `kv-q-card${isBad ? ' is-invalid' : ''}${isEditing ? ' is-editing' : ' is-preview'}`,
      dataset: { qKey: q.question_key },
    });
    const localCleanups = [];
    cardCleanups.set(card, localCleanups);

    if (isEditing) {
      mountEditableQuestionCard(card, q, idx, {
        isBad,
        total: questions.length,
        showDoneBtn: viewMode === 'preview',
        localCleanups,
        onChangeQuestion: (targetIdx, nextQuestion) => {
          questions[targetIdx] = nextQuestion;
          rerenderCard(targetIdx);
          emitChangeNow();
        },
        onDoneEdit: (targetQ, targetIdx) => {
          flushEmitChange();
          editingKeys.delete(targetQ.question_key);
          rerenderCard(targetIdx);
        },
        onMoveUp: moveQuestionUp,
        onMoveDown: moveQuestionDown,
        onDelete: deleteQuestion,
        rerenderCard,
        emitChangeNow,
        scheduleEmitChange,
        flushEmitChange,
      });
    } else {
      mountPreviewQuestionCard(card, q, idx, {
        isBad,
        total: questions.length,
        onStartEdit: (targetQ, targetIdx) => {
          flushEmitChange();
          editingKeys.add(targetQ.question_key);
          rerenderCard(targetIdx);
        },
        onMoveUp: moveQuestionUp,
        onMoveDown: moveQuestionDown,
        onDelete: deleteQuestion,
      });
    }
    return card;
  }

  function rerenderCard(idx) {
    const q = questions[idx];
    const oldCard = listWrap.children[idx];
    if (!q || !oldCard) {
      renderList();
      return;
    }
    const prevScrollTop = listScrollWrap.scrollTop;
    cleanupCard(oldCard);
    const newCard = buildQuestionCard(q, idx);
    oldCard.replaceWith(newCard);
    listScrollWrap.scrollTop = prevScrollTop;
  }

  function renderList() {
    const prevScrollTop = listScrollWrap.scrollTop;
    cleanupAllCards();
    countMetaEl.textContent = `${questions.length}/200 câu`;
    clearEl(listWrap);

    questions.forEach((q, idx) => {
      listWrap.appendChild(buildQuestionCard(q, idx));
    });
    listScrollWrap.scrollTop = prevScrollTop;
  }

  renderList();

  return {
    getQuestions,
    flush: flushEmitChange,
    setInvalidKeys(keySet) {
      invalidKeys = keySet instanceof Set ? keySet : new Set();
      listWrap.querySelectorAll('.kv-q-card').forEach((card, idx) => {
        const k = card.dataset.qKey;
        const bad = invalidKeys.has(k);
        card.classList.toggle('is-invalid', bad);
        const errPill = card.querySelector('.kv-q-card-err-pill');
        if (errPill) {
          errPill.hidden = !bad;
          if (bad && questions[idx]) errPill.textContent = getCardErrorBadgeText(questions[idx]);
        }
      });
    },
    scrollToQuestion(qKey) {
      if (qKey && viewMode === 'preview' && !editingKeys.has(qKey)) {
        editingKeys.add(qKey);
        const idx = questions.findIndex((q) => q.question_key === qKey);
        if (idx >= 0) rerenderCard(idx);
        else renderList();
      }
      const target = listWrap.querySelector(`.kv-q-card[data-q-key="${CSS.escape(qKey)}"]`);
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    },
    destroy() {
      cancelPendingEmit();
      cleanupAllCards();
      modeTabs.destroy();
    },
  };
}
