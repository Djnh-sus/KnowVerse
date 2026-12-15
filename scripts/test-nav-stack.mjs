// scripts/test-nav-stack.mjs — Kiểm thử đơn vị cho bộ điều phối ngăn xếp Escape & popstate (src/app/nav-stack.js).
import assert from 'node:assert/strict';
import { createNavStack, NAV_PRIORITIES } from '../src/app/nav-stack.js';

function createMockEnv(initialUrl = '/#/') {
  const listeners = { keydown: [], popstate: [] };
  const stack = [{ state: null, url: initialUrl }];
  let cursor = 0;

  const win = {
    location: {
      protocol: 'http:',
      get pathname() {
        return stack[cursor].url.split('?')[0].split('#')[0] || '/';
      },
      get search() {
        const noHash = stack[cursor].url.split('#')[0];
        const qi = noHash.indexOf('?');
        return qi >= 0 ? noHash.slice(qi) : '';
      },
      get hash() {
        const hi = stack[cursor].url.indexOf('#');
        return hi >= 0 ? stack[cursor].url.slice(hi) : '';
      },
    },
    history: {
      get state() {
        return stack[cursor].state;
      },
      get length() {
        return stack.length;
      },
      pushState(state, _title, url) {
        stack.splice(cursor + 1);
        stack.push({ state: state ? { ...state } : null, url: String(url) });
        cursor = stack.length - 1;
      },
      replaceState(state, _title, url) {
        stack[cursor] = { state: state ? { ...state } : null, url: String(url) };
      },
      back() {
        if (cursor <= 0) return;
        cursor -= 1;
        const ev = { type: 'popstate', state: stack[cursor].state, stopped: false, stopImmediatePropagation() { this.stopped = true; } };
        for (const fn of [...listeners.popstate]) {
          fn(ev);
          if (ev.stopped) break;
        }
      },
    },
    addEventListener(type, fn) {
      if (listeners[type]) listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      const i = listeners[type].indexOf(fn);
      if (i >= 0) listeners[type].splice(i, 1);
    },
    setTimeout(fn) {
      return setTimeout(fn, 10);
    },
  };

  const doc = {
    addEventListener(type, fn) {
      if (listeners[type]) listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      const i = listeners[type].indexOf(fn);
      if (i >= 0) listeners[type].splice(i, 1);
    },
  };

  const pressEsc = () => {
    const ev = {
      key: 'Escape',
      defaultPrevented: false,
      stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; },
    };
    for (const fn of [...listeners.keydown]) {
      fn(ev);
      if (ev.stopped) break;
    }
    return ev;
  };

  const getCursor = () => cursor;
  const getCurrentUrl = () => stack[cursor].url;

  return { win, doc, pressEsc, getCursor, getCurrentUrl, listeners };
}

// 1. Ưu tiên LIFO theo priority: popover (30) -> modal (20) -> page (10)
{
  const env = createMockEnv('/#mon=toan');
  const nav = createNavStack({ win: env.win, doc: env.doc });
  nav.init();
  const closed = [];

  nav.push({ id: 'page', priority: NAV_PRIORITIES.PAGE, trackHistory: true, onBack: () => { closed.push('page'); nav.remove('page'); } });
  nav.push({ id: 'modal', priority: NAV_PRIORITIES.MODAL, trackHistory: true, onBack: () => { closed.push('modal'); nav.remove('modal'); } });
  nav.push({ id: 'pop', priority: NAV_PRIORITIES.POPOVER, trackHistory: false, onBack: () => { closed.push('pop'); nav.remove('pop'); } });

  assert.equal(env.getCursor(), 2, 'Chỉ page và modal tạo entry history');
  const e1 = env.pressEsc();
  assert.equal(e1.defaultPrevented, true);
  assert.deepEqual(closed, ['pop']);
  assert.equal(env.getCursor(), 2);

  env.pressEsc();
  assert.deepEqual(closed, ['pop', 'modal']);
  assert.equal(env.getCursor(), 1);

  env.pressEsc();
  assert.deepEqual(closed, ['pop', 'modal', 'page']);
  assert.equal(env.getCursor(), 0);
  assert.equal(env.getCurrentUrl(), '/#mon=toan');
  nav.destroy();
}

// 2. Popover (trackHistory: false) trên page có history: Back khôi phục URL + kvNavToken cũ rồi mới đóng page
{
  const env = createMockEnv('/#mon=toan');
  const nav = createNavStack({ win: env.win, doc: env.doc });
  nav.init();
  const closed = [];

  nav.push({ id: 'composer', priority: NAV_PRIORITIES.PAGE, trackHistory: true, onBack: () => { closed.push('composer'); nav.remove('composer'); } });
  const composerTok = env.win.history.state.kvNavToken;
  nav.push({ id: 'menu', priority: NAV_PRIORITIES.MENU, trackHistory: false, onBack: () => { closed.push('menu'); nav.remove('menu'); } });

  env.win.history.back();
  assert.deepEqual(closed, ['menu'], 'Back lần 1 chỉ đóng menu');
  assert.equal(nav.isHashSuppressed(), true, 'Phải chặn hashchange trong nhịp khôi phục');
  assert.equal(env.win.history.state.kvNavToken, composerTok, 'Phải bảo toàn kvNavToken của composer bên dưới');

  // Đóng composer bằng nút Quay về -> phải pop đúng entry composer về cursor 0
  nav.remove('composer');
  assert.equal(env.getCursor(), 0, 'Đóng composer bằng nút phải rút gọn history về cursor 0');
  nav.destroy();
}

// 3. beforeClose trả false khi bấm Back -> re-push layer cha TRƯỚC hộp thoại xác nhận mở bên trên
{
  const env = createMockEnv('/#mon=toan');
  const nav = createNavStack({ win: env.win, doc: env.doc });
  nav.init();
  let dirty = true;
  let confirmOpen = false;
  let composerOpen = true;

  nav.push({
    id: 'composer',
    priority: NAV_PRIORITIES.PAGE,
    trackHistory: true,
    isOpen: () => composerOpen,
    onBack: () => {
      if (dirty) {
        confirmOpen = true;
        nav.push({
          id: 'confirm',
          priority: NAV_PRIORITIES.MODAL,
          trackHistory: true,
          isOpen: () => confirmOpen,
          onBack: () => {
            confirmOpen = false;
            nav.remove('confirm');
          },
        });
        return false;
      }
      composerOpen = false;
      nav.remove('composer');
      return true;
    },
  });

  env.win.history.back();
  assert.equal(composerOpen, true, 'Composer vẫn mở khi đang hỏi xác nhận');
  assert.equal(confirmOpen, true, 'Hộp thoại xác nhận phải được mở');
  assert.equal(env.getCursor(), 2, 'Phải có đủ 2 entry: composer rồi đến confirm');

  // Bấm Back trên confirm -> quay lại composer (ở lại)
  env.win.history.back();
  assert.equal(confirmOpen, false);
  assert.equal(composerOpen, true);
  assert.equal(env.getCursor(), 1);

  // Đánh dấu đã lưu -> bấm Back đóng composer
  dirty = false;
  env.win.history.back();
  assert.equal(composerOpen, false);
  assert.equal(env.getCursor(), 0);
  nav.destroy();
}

// 4. externalHistory nhường popstate cho content-router khi không có lớp cao hơn
{
  const env = createMockEnv('/bai/123');
  const nav = createNavStack({ win: env.win, doc: env.doc });
  nav.init();
  let routerSawPop = false;
  env.win.addEventListener('popstate', (ev) => {
    if (!nav.isPopstateConsumed(ev)) routerSawPop = true;
  });

  env.win.history.pushState({ kvRouteId: 1 }, '', '/bai/123');
  nav.push({ id: 'reader', priority: NAV_PRIORITIES.MODAL, trackHistory: false, externalHistory: true, onBack: () => nav.remove('reader') });

  env.win.history.back();
  assert.equal(routerSawPop, true, 'content-router phải nhận popstate cho overlay externalHistory');
  nav.destroy();
}

console.log('PASS [4/4] nav-stack.js (priority LIFO, popover restoreState, blocked beforeClose + confirm, externalHistory)');
