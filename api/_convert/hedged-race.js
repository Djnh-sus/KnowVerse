// api/_convert/hedged-race.js — Đua song song có trễ (Staggered Hedged Racing) cho chuỗi model Gemini.
import {
  GEMINI_TIMEOUT_SCAN_MS,
  GEMINI_TIMEOUT_FORMAT_MS,
  TOTAL_UPSTREAM_BUDGET_MS,
  HEDGE_DELAY_SCAN_MS,
  HEDGE_DELAY_FORMAT_MS,
  MAX_CONCURRENT_LANES,
  RETRIABLE_HTTP_STATUSES,
} from './constants.js';
import { callGeminiWithThinkingFallback } from './gemini-client.js';
import { sanitizeConvertOutput } from './sanitizers.js';

export class HedgedGeminiRace {
  constructor({
    candidates,
    apiKey,
    effectiveMode,
    kind,
    lineCount,
    systemInstruction,
    userPrompt,
    responseSchema,
    startedAt,
    clientAbortSignal = null,
  }) {
    this.candidates = candidates;
    this.apiKey = apiKey;
    this.effectiveMode = effectiveMode;
    this.kind = kind;
    this.lineCount = lineCount;
    this.systemInstruction = systemInstruction;
    this.userPrompt = userPrompt;
    this.responseSchema = responseSchema;
    this.startedAt = startedAt;
    this.clientAbortSignal = clientAbortSignal;

    this.perAttemptCapMs = effectiveMode === 'scan' ? GEMINI_TIMEOUT_SCAN_MS : GEMINI_TIMEOUT_FORMAT_MS;
    this.hedgeDelayMs = effectiveMode === 'scan' ? HEDGE_DELAY_SCAN_MS : HEDGE_DELAY_FORMAT_MS;
    this.raceAbort = new AbortController();
    this.attemptQueue = candidates.map((model) => ({ model, isRetry: false }));
    this.overloadedModels = [];

    this.nextIndex = 0;
    this.activeCount = 0;
    this.settled = false;
    this.retryPassQueued = false;
    this.hedgeTimer = null;
    this.hardTimer = null;
    this.firstLaunchAt = 0;

    this.lastFailure = null;
    this.allOverloaded = true;
    this.allTimeout = true;
    this.sawOverload = false;

    this.resolve = null;
    this.boundClientAbort = () => this.onClientAbort();
  }

  remainingMs() {
    return TOTAL_UPSTREAM_BUDGET_MS - (Date.now() - this.startedAt);
  }

  run() {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.start();
    });
  }

  start() {
    this.hardTimer = setTimeout(() => this.onHardTimeout(), Math.max(1000, this.remainingMs() + 250));

    if (this.clientAbortSignal) {
      if (this.clientAbortSignal.aborted) {
        this.onClientAbort();
        return;
      }
      this.clientAbortSignal.addEventListener('abort', this.boundClientAbort, { once: true });
    }

    if (!this.launchNext()) {
      this.finishFailure();
    }
  }

  onHardTimeout() {
    if (this.settled) return;
    this.allOverloaded = false;
    if (!this.lastFailure) {
      this.lastFailure = { model: this.candidates[0] || '', status: 504, errStatus: 'BUDGET_EXCEEDED' };
    }
    this.finishFailure();
  }

  cleanupTimers() {
    if (this.hedgeTimer) {
      clearTimeout(this.hedgeTimer);
      this.hedgeTimer = null;
    }
    if (this.hardTimer) {
      clearTimeout(this.hardTimer);
      this.hardTimer = null;
    }
    this.clientAbortSignal?.removeEventListener?.('abort', this.boundClientAbort);
  }

  onClientAbort() {
    if (this.settled) return;
    this.settled = true;
    this.cleanupTimers();
    this.raceAbort.abort();
    this.resolve({ ok: false, aborted: true, lastFailure: null, allOverloaded: false, allTimeout: false, sawOverload: false });
  }

  finishSuccess(model, result) {
    if (this.settled) return;
    this.settled = true;
    this.cleanupTimers();
    this.raceAbort.abort();
    this.resolve({ ok: true, model, result });
  }

  finishFailure() {
    if (this.settled) return;
    this.settled = true;
    this.cleanupTimers();
    this.raceAbort.abort();
    this.resolve({
      ok: false,
      aborted: false,
      lastFailure: this.lastFailure,
      allOverloaded: this.allOverloaded,
      allTimeout: this.allTimeout,
      sawOverload: this.sawOverload,
    });
  }

  queueOverloadRetriesIfNeeded() {
    if (this.retryPassQueued || this.nextIndex < this.attemptQueue.length || this.overloadedModels.length === 0) {
      return;
    }
    if (this.remainingMs() <= 6000) return;
    this.retryPassQueued = true;
    for (const model of this.overloadedModels.slice(0, 2)) {
      this.attemptQueue.push({ model, isRetry: true });
    }
  }

  scheduleHedge() {
    if (this.settled || this.hedgeTimer) return;
    if (this.nextIndex >= this.attemptQueue.length || this.activeCount >= MAX_CONCURRENT_LANES) return;
    if (this.remainingMs() < 3000) return;
    this.hedgeTimer = setTimeout(() => {
      this.hedgeTimer = null;
      if (this.settled) return;
      if (this.activeCount < MAX_CONCURRENT_LANES && this.nextIndex < this.attemptQueue.length && this.remainingMs() >= 2200) {
        this.launchNext();
      }
    }, this.hedgeDelayMs);
  }

  launchNext() {
    if (this.settled) return false;
    this.queueOverloadRetriesIfNeeded();
    if (this.nextIndex >= this.attemptQueue.length) return false;

    if (this.remainingMs() < 2000) {
      this.allOverloaded = false;
      this.lastFailure = { model: this.attemptQueue[this.nextIndex].model, status: 504, errStatus: 'BUDGET_EXCEEDED' };
      this.nextIndex = this.attemptQueue.length;
      return false;
    }

    const item = this.attemptQueue[this.nextIndex];
    this.nextIndex += 1;
    if (!this.firstLaunchAt) this.firstLaunchAt = Date.now();
    this.activeCount += 1;

    if (this.hedgeTimer) {
      clearTimeout(this.hedgeTimer);
      this.hedgeTimer = null;
    }
    this.scheduleHedge();
    this.runAttempt(item);
    return true;
  }

  async runAttempt(item) {
    try {
      if (item.isRetry) {
        await new Promise((r) => setTimeout(r, 700));
        if (this.settled || this.raceAbort.signal.aborted) return;
      }

      if (this.remainingMs() < 2000) {
        this.allOverloaded = false;
        this.lastFailure = { model: item.model, status: 504, errStatus: 'BUDGET_EXCEEDED' };
        return;
      }

      const callRes = await callGeminiWithThinkingFallback({
        apiKey: this.apiKey,
        model: item.model,
        mode: this.effectiveMode,
        kind: this.kind,
        systemInstruction: this.systemInstruction,
        userPrompt: this.userPrompt,
        responseSchema: this.responseSchema,
        timeoutCapMs: this.perAttemptCapMs,
        getRemainingMs: () => this.remainingMs(),
        externalSignal: this.raceAbort.signal,
        shouldStop: () => this.settled,
      });

      if (this.settled || callRes.canceled) return;
      if (!callRes.ok) {
        this.handleCallFailure(item, callRes);
        return;
      }
      this.handleCallSuccess(item, callRes.rawText);
    } finally {
      this.onAttemptSettled();
    }
  }

  handleCallFailure(item, callRes) {
    this.lastFailure = { model: item.model, status: callRes.status, errStatus: callRes.errStatus };
    const isOverload = callRes.status === 503 || callRes.status === 429;
    if (isOverload) {
      this.sawOverload = true;
      if (!item.isRetry && !this.overloadedModels.includes(item.model)) {
        this.overloadedModels.push(item.model);
      }
    }
    if (!isOverload && !callRes.timeout) this.allOverloaded = false;
    if (!callRes.timeout) this.allTimeout = false;

    const nextPlanned =
      this.attemptQueue[this.nextIndex]?.model ||
      (!this.retryPassQueued && this.remainingMs() > 6000 ? this.overloadedModels[0] : '') ||
      '';
    if (nextPlanned && (callRes.timeout || RETRIABLE_HTTP_STATUSES.has(callRes.status))) {
      console.warn('[api/convert] model_fallback', {
        from: item.model,
        to: nextPlanned,
        status: callRes.status,
        reason: callRes.errStatus,
        ms: Date.now() - this.startedAt,
      });
    }
  }

  handleCallSuccess(item, rawText) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      this.allOverloaded = false;
      this.allTimeout = false;
      this.lastFailure = { model: item.model, status: 502, errStatus: 'BAD_JSON' };
      return;
    }

    const result = sanitizeConvertOutput(parsed, this.effectiveMode, this.kind, this.lineCount);
    if (!result) {
      this.allOverloaded = false;
      this.allTimeout = false;
      this.lastFailure = { model: item.model, status: 502, errStatus: 'SCHEMA_MISMATCH' };
      return;
    }

    this.finishSuccess(item.model, result);
  }

  onAttemptSettled() {
    this.activeCount = Math.max(0, this.activeCount - 1);
    if (this.settled) return;

    this.queueOverloadRetriesIfNeeded();
    const pastHedge = this.firstLaunchAt > 0 && Date.now() - this.firstLaunchAt >= this.hedgeDelayMs;
    const canLaunchAnother =
      this.nextIndex < this.attemptQueue.length &&
      (this.activeCount === 0 || (pastHedge && this.activeCount < MAX_CONCURRENT_LANES));

    if (canLaunchAnother) {
      if (!this.launchNext() && this.activeCount === 0) {
        this.finishFailure();
      }
    } else if (this.activeCount === 0) {
      this.finishFailure();
    } else {
      this.scheduleHedge();
    }
  }
}

/**
 * Đua song song có trễ (Staggered Hedged Racing):
 * - Gọi model chính ngay lập tức; nếu khỏe sẽ xong trong 1 call duy nhất.
 * - Nếu model lỗi nhanh (503/429/404) -> gọi ngay model tiếp theo.
 * - Nếu model treo quá hedgeDelayMs -> giữ nguyên model cũ và tung thêm model dự phòng chạy song song (tối đa MAX_CONCURRENT_LANES).
 * - Model đầu tiên trả về HTTP 200 + JSON hợp lệ schema sẽ hủy toàn bộ lane còn lại ngay lập tức.
 */
export function raceGeminiCandidates(options) {
  return new HedgedGeminiRace(options).run();
}
