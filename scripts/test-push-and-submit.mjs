// scripts/test-push-and-submit.mjs — Kiểm tra hàm xác nhận nộp bài (Azota/LMS) và payload Web Push.
import assert from 'node:assert/strict';
import { computeQuizSubmitSummary } from '../src/features/content/quiz-submit-confirm.js';
import { buildPushTargetUrl, buildPushPayload } from '../api/_push-worker.js';
import {
  urlBase64ToUint8Array,
  enableDevicePush,
  disableDevicePush,
  syncDevicePushAccount,
} from '../src/app/push-client.js';

// 1. Kiểm tra computeQuizSubmitSummary với 3 dạng câu (MCQ, TF 4 ý thiếu 1 phần, TLN)
{
  const questions = [
    { id: 'q1', qtype: 'mcq' },
    { id: 'q2', qtype: 'mcq' },
    { id: 'q3', qtype: 'tf' },
    { id: 'q4', qtype: 'tf' },
    { id: 'q5', qtype: 'short' },
    { id: 'q6', qtype: 'short' },
  ];
  const responses = new Map([
    ['q1', { origIndex: 1, dispIndex: 0 }],
    ['q3', { values: [true, false, true, false] }],
    ['q4', { values: [true, null, false, null] }],
    ['q5', { text: '42' }],
    ['q6', { text: '   ' }],
  ]);

  const s = computeQuizSubmitSummary(questions, responses);
  assert.equal(s.total, 6);
  assert.equal(s.answered, 3);
  assert.equal(s.unanswered, 3);
  assert.equal(s.partialTf, 1);
  assert.deepEqual(
    s.missingItems.map((m) => ({ number: m.number, partial: m.partial })),
    [
      { number: 2, partial: false },
      { number: 4, partial: true },
      { number: 6, partial: false },
    ]
  );

  // Trường hợp trả lời đủ 100%
  responses.set('q2', { origIndex: 0, dispIndex: 0 });
  responses.set('q4', { values: [true, false, true, true] });
  responses.set('q6', { text: 'x = 1' });
  const full = computeQuizSubmitSummary(questions, responses);
  assert.equal(full.answered, 6);
  assert.equal(full.unanswered, 0);
  assert.equal(full.missingItems.length, 0);
}

// 2. Kiểm tra buildPushTargetUrl & buildPushPayload
{
  assert.equal(buildPushTargetUrl({ type: 'class_post', post_id: 'abc-123' }), '/bai/lop-abc-123');
  assert.equal(buildPushTargetUrl({ type: 'revision', contribution_id: 'c-999' }), '/bai/c-999');
  assert.equal(buildPushTargetUrl({ type: 'school', school_id: 's-1' }), '/');
  assert.equal(buildPushTargetUrl(null), '/');

  const payload = buildPushPayload({
    title: 'Bài tự luyện mới - Toán',
    body: 'Đề kiểm tra giữa kì 1',
    kind: 'class_post',
    linkRef: { type: 'class_post', post_id: 'p-42' },
  });
  assert.equal(payload.url, '/bai/lop-p-42');
  assert.equal(payload.tag, 'kv-class_post-p-42');
  assert.equal(payload.title, 'Bài tự luyện mới - Toán');
}

// 3. Kiểm tra chuyển đổi VAPID base64url -> Uint8Array
{
  const arr = urlBase64ToUint8Array('SGVsbG8');
  assert.ok(arr instanceof Uint8Array);
  assert.equal(Buffer.from(arr).toString('utf8'), 'Hello');
}

// 4. Kiểm tra enableDevicePush / disableDevicePush / syncDevicePushAccount với PostgrestBuilder-like (chỉ có .then, KHÔNG có .catch)
{
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
  const origNotification = globalThis.Notification;
  const origLocalStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;

  const store = new Map();
  let activeSub = null;
  const rpcCalls = [];

  // Thenable mô phỏng đúng PostgrestFilterBuilder (có .then, không có .catch)
  function makePostgrestThenable(result, shouldReject = false) {
    return {
      then(onFulfilled, onRejected) {
        return shouldReject
          ? Promise.reject(result).then(onFulfilled, onRejected)
          : Promise.resolve(result).then(onFulfilled, onRejected);
      },
    };
  }

  function makeMockSub(endpoint) {
    return {
      endpoint,
      toJSON: () => ({ endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } }),
      unsubscribe: async () => {
        activeSub = null;
        return true;
      },
    };
  }

  const mockReg = {
    pushManager: {
      getSubscription: async () => activeSub,
      subscribe: async () => {
        activeSub = makeMockSub('https://push.example/sub-1');
        return activeSub;
      },
    },
  };

  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.Notification = {
    permission: 'granted',
    requestPermission: async () => 'granted',
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'TestAgent/1.0',
      serviceWorker: {
        register: async () => mockReg,
        ready: Promise.resolve(mockReg),
      },
    },
  });
  globalThis.window = {
    location: { protocol: 'https:' },
    PushManager: function PushManager() {},
    Notification: globalThis.Notification,
    KV_ME: { id: 'user-a' },
  };
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ configured: true, publicKey: 'SGVsbG8' }),
  });

  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: globalThis.window.KV_ME.id } } }) },
    rpc(name, params) {
      rpcCalls.push({ name, params });
      if (name === 'upsert_push_subscription') {
        return makePostgrestThenable({ data: { ok: true, subscription_count: 1 }, error: null });
      }
      // Cả update_notification_prefs và delete_push_subscription đều trả thenable không có .catch
      return makePostgrestThenable({ data: { ok: true }, error: null });
    },
  };

  try {
    const enRes = await enableDevicePush(sb);
    assert.equal(enRes.ok, true, 'enableDevicePush phải thành công dù sb.rpc không có .catch');
    assert.equal(store.get('kv_push_owner_uid'), 'user-a');
    assert.ok(rpcCalls.some((c) => c.name === 'update_notification_prefs' && c.params?.p_prefs?.push?.class_posts === true));

    // Đổi sang user-b trên cùng trình duyệt: syncDevicePushAccount phải gỡ subscription của user-a
    globalThis.window.KV_ME = { id: 'user-b' };
    const syncRes = await syncDevicePushAccount(sb, 'user-b');
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.action, 'unsubscribed_other_account');
    assert.equal(activeSub, null);
    assert.equal(store.get('kv_push_owner_uid'), undefined);

    // Bật lại cho user-b rồi tắt hẳn: disableDevicePush phải chạy qua cả delete_push_subscription & update_notification_prefs không nổ TypeError
    const enB = await enableDevicePush(sb);
    assert.equal(enB.ok, true);
    const disRes = await disableDevicePush(sb);
    assert.equal(disRes.ok, true, 'disableDevicePush phải thành công dù sb.rpc không có .catch');
    assert.ok(rpcCalls.some((c) => c.name === 'delete_push_subscription'));
    assert.ok(rpcCalls.some((c) => c.name === 'update_notification_prefs' && c.params?.p_prefs?.push?.class_posts === false));
  } finally {
    globalThis.window = origWindow;
    if (origNavigator !== undefined) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator });
    }
    globalThis.Notification = origNotification;
    globalThis.localStorage = origLocalStorage;
    globalThis.fetch = origFetch;
  }
}

console.log('ALL PUSH & QUIZ SUBMIT CONFIRM TESTS PASSED');
