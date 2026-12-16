// src/ui/async-tab-controller.js — Chuẩn hóa vòng đời tải tab bất đồng bộ (AbortController + renderToken + khung lỗi kèm nút Thử lại).
import { h, clearEl, renderStateBox, swapLoadingToContent } from './dom.js';
import { iconRetry } from './icons.js';
import { translateError } from '../app/errors.js';

function isAbortLikeError(err, signal) {
  if (signal?.aborted) return true;
  if (!err) return false;
  if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return true;
  return false;
}

/**
 * Tạo khung báo lỗi tải dữ liệu tab kèm nút "Thử lại" chuẩn (thuần DOM, không innerHTML).
 * @param {{ title?: string, message?: string, onRetry?: () => void }} [opts]
 * @returns {HTMLElement}
 */
export function renderTabErrorBox({
  title = 'Không tải được dữ liệu',
  message = 'Kiểm tra kết nối mạng rồi thử lại.',
  onRetry = null,
} = {}) {
  const titleEl = title
    ? h('p', { className: 'kv-tab-error-title' }, String(title))
    : null;
  const msgEl = message
    ? h('p', { className: 'kv-app-state-msg kv-tab-error-msg' }, String(message))
    : null;

  const retryBtn =
    typeof onRetry === 'function'
      ? h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost kv-tab-error-retry',
            onClick: () => onRetry(),
          },
          iconRetry({ size: 15 }),
          h('span', null, 'Thử lại')
        )
      : null;

  return h(
    'div',
    {
      className: 'kv-app-state is-error kv-tab-error-box',
      role: 'alert',
    },
    titleEl,
    msgEl,
    retryBtn
  );
}

/**
 * Tạo bộ điều khiển tải bất đồng bộ cho một tab/khu vực:
 * - Tự cấp AbortController + renderToken, hủy yêu cầu cũ khi gọi lại hoặc destroy().
 * - Tự bỏ qua kết quả/lỗi stale.
 * - Tự hiển thị renderTabErrorBox kèm nút "Thử lại" khi xảy ra lỗi (trừ AbortError).
 *
 * @param {{
 *   container?: HTMLElement|null,
 *   onLoad: (ctx: { signal: AbortSignal, token: number, args: any, isCurrent: () => boolean }) => Promise<any>|any,
 *   onRender?: (data: any, ctx: { container: HTMLElement|null, token: number, args: any, isCurrent: () => boolean }) => Promise<any>|any,
 *   onError?: (err: any, ctx: { container: HTMLElement|null, retry: () => Promise<any>, token: number, args: any, isCurrent: () => boolean }) => boolean|void,
 *   loadingText?: string|false|null,
 *   errorTitle?: string,
 * }} opts
 */
export function createAsyncTabController({
  container = null,
  onLoad,
  onRender = null,
  onError = null,
  loadingText = 'Đang tải dữ liệu...',
  errorTitle = 'Không tải được dữ liệu',
} = {}) {
  let renderToken = 0;
  let activeAbort = null;
  let destroyed = false;
  let lastArgs = undefined;

  function isContainerAlive() {
    if (!container) return true;
    return container.isConnected !== false;
  }

  function isCurrent(token) {
    return !destroyed && token === renderToken && isContainerAlive();
  }

  function abort() {
    renderToken += 1;
    if (activeAbort) {
      try {
        activeAbort.abort();
      } catch {
        // Bỏ qua lỗi khi đã abort trước đó
      }
      activeAbort = null;
    }
  }

  async function run(args = undefined) {
    if (destroyed) return null;
    lastArgs = args;
    abort();

    const token = ++renderToken;
    const controller = typeof AbortController === 'function' ? new AbortController() : { signal: { aborted: false }, abort() { this.signal.aborted = true; } };
    activeAbort = controller;

    const showLoading = Boolean(container && loadingText !== false && loadingText !== null);
    let loadingNode = null;
    if (showLoading) {
      clearEl(container);
      loadingNode = renderStateBox('loading', loadingText || 'Đang tải dữ liệu...');
      container.appendChild(loadingNode);
    }

    const loadCtx = {
      signal: controller.signal,
      token,
      args,
      isCurrent: () => isCurrent(token),
    };

    try {
      const data = typeof onLoad === 'function' ? await onLoad(loadCtx) : undefined;
      if (!isCurrent(token) || controller.signal.aborted) return null;

      if (activeAbort === controller) {
        activeAbort = null;
      }

      if (typeof onRender === 'function') {
        const renderCtx = {
          container,
          token,
          args,
          isCurrent: () => isCurrent(token),
        };
        const mountRendered = (res) => {
          if (typeof Node !== 'undefined' && res instanceof Node && container && res.parentNode !== container) {
            container.appendChild(res);
          }
        };

        if (container && loadingNode && loadingNode.isConnected) {
          let pendingPromise = null;
          await swapLoadingToContent(container, () => {
            if (!isCurrent(token)) return;
            const res = onRender(data, renderCtx);
            if (res && typeof res.then === 'function') {
              pendingPromise = res;
            } else {
              mountRendered(res);
            }
          });
          if (pendingPromise) {
            const resolved = await pendingPromise;
            if (isCurrent(token)) mountRendered(resolved);
          }
        } else {
          if (container && showLoading) clearEl(container);
          const res = await onRender(data, renderCtx);
          if (isCurrent(token)) mountRendered(res);
        }
      }

      return data;
    } catch (err) {
      if (activeAbort === controller) {
        activeAbort = null;
      }
      if (isAbortLikeError(err, controller.signal) || !isCurrent(token)) {
        return null;
      }

      const errorCtx = {
        container,
        retry: () => reload(),
        token,
        args,
        isCurrent: () => isCurrent(token),
      };
      let handled = false;
      if (typeof onError === 'function') {
        handled = onError(err, errorCtx) === true;
      }
      if (!handled && container && isCurrent(token)) {
        clearEl(container);
        const message = translateError(err, 'Không tải được dữ liệu. Kiểm tra kết nối rồi thử lại.');
        container.appendChild(
          renderTabErrorBox({
            title: errorTitle,
            message,
            onRetry: () => reload(),
          })
        );
      }
      return null;
    }
  }

  function reload() {
    return run(lastArgs);
  }

  function destroy() {
    destroyed = true;
    abort();
  }

  return {
    run,
    reload,
    abort,
    getToken: () => renderToken,
    isCurrent,
    destroy,
  };
}
