// src/features/auth/auth-flow.js — Luồng xác thực Supabase: email, Google OAuth PKCE, hồ sơ, phục hồi phiên, KV_AUTH.
import { translateAuthError } from '../../app/errors.js';
import { savePendingDeepRoute } from '../../app/content-router.js';
import { syncDevicePushAccount } from '../../app/push-client.js';
import { createAuthFormUI } from './auth-form-ui.js';

const OTP_TYPES = ['signup', 'email', 'recovery'];
const PROFILE_COLS = 'display_name, role, created_at, avatar_path';
const RECOVERY_FLAG_KEY = 'kv_pw_recovery_v1';

// Tham số trên URL lúc nạp trang: liên kết email (token_hash), Google OAuth quay về (code PKCE) hoặc báo lỗi.
function readLinkParams() {
  const urlParams = new URLSearchParams(window.location.search);
  const linkErrorCode = urlParams.get('error_code');
  const rawUrlCode = (urlParams.get('code') || '').trim();
  const isShareUrlCode = /^[A-Za-z0-9]{6,12}$/.test(rawUrlCode);
  const tokenHash = urlParams.get('token_hash');
  const hasOAuthCode = Boolean(rawUrlCode && !isShareUrlCode);
  return {
    tokenHash,
    type: urlParams.get('type'),
    errorCode: linkErrorCode,
    hasError: Boolean(linkErrorCode || urlParams.get('error_description') || urlParams.get('error')),
    hasOAuthCode,
    cameFromLink: Boolean(tokenHash || hasOAuthCode),
  };
}

function cleanUrl() {
  window.history.replaceState({}, '', window.location.pathname + window.location.hash);
}

function setRecoveryFlag(on) {
  try {
    if (on) sessionStorage.setItem(RECOVERY_FLAG_KEY, '1');
    else sessionStorage.removeItem(RECOVERY_FLAG_KEY);
  } catch {
    // Bỏ qua nếu sessionStorage bị chặn
  }
}

function hasRecoveryFlag() {
  try {
    return sessionStorage.getItem(RECOVERY_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

function buildAuthUser(user, profile) {
  return {
    id: user.id,
    name: profile.display_name || 'Bạn',
    email: user.email || '',
    role: profile.role || 'user',
    createdAt: profile.created_at || null,
    avatarPath: profile.avatar_path || null,
    provider: user.app_metadata?.provider === 'google' ? 'google' : 'email',
  };
}

function cacheKeyFor(userId) {
  return `kv_me_cache_v3_${userId}`;
}

function readCachedProfile(user) {
  try {
    const cachedRaw = localStorage.getItem(cacheKeyFor(user.id));
    if (!cachedRaw) return null;
    const cached = JSON.parse(cachedRaw);
    if (!cached || cached.id !== user.id || !cached.name) return null;
    return {
      display_name: cached.name,
      role: cached.role || 'user',
      created_at: cached.createdAt || null,
      avatar_path: cached.avatarPath || null,
    };
  } catch {
    return null; // Bỏ qua nếu localStorage bị khóa
  }
}

function clearCachedProfile(userId) {
  try {
    localStorage.removeItem(cacheKeyFor(userId));
  } catch {
    // Bỏ qua
  }
}

// Cổng KV_AUTH cho portal.js: tải bài đóng góp & thống kê sao của bản thân.
async function fetchMyContributions(sb, userId) {
  if (!userId) return [];
  const { data, error } = await sb
    .from('contributions')
    .select('id, kind, state, created_at, lessons(title, subjects(name, grade_id))')
    .eq('author_id', userId)
    .neq('state', 'deleted')
    .order('created_at', { ascending: false })
    .limit(20);
  if (error || !Array.isArray(data)) return [];
  return data;
}

async function fetchMyStarStats(sb, userId) {
  if (!userId) return { avg: 0, count: 0 };
  try {
    const [cardRes, ratingsRes] = await Promise.all([
      sb.rpc('profile_card', { p_user: userId }),
      sb.from('contributions').select('id, contribution_ratings(stars)').eq('author_id', userId).neq('state', 'deleted'),
    ]);
    let ratingCount = 0;
    let ratingSum = 0;
    if (!ratingsRes.error && Array.isArray(ratingsRes.data)) {
      for (const c of ratingsRes.data) {
        const list = Array.isArray(c.contribution_ratings) ? c.contribution_ratings : [];
        for (const r of list) {
          const s = Number(r?.stars);
          if (Number.isFinite(s) && s > 0) {
            ratingCount += 1;
            ratingSum += s;
          }
        }
      }
    }
    const cardAvg = !cardRes.error && cardRes.data ? Number(cardRes.data.avg_rating ?? 0) : 0;
    const avg = cardAvg || (ratingCount > 0 ? ratingSum / ratingCount : 0);
    return { avg: Number.isFinite(avg) ? avg : 0, count: ratingCount };
  } catch {
    return { avg: 0, count: 0 };
  }
}

export function initAuthFlow({ sb, form, portal }) {
  const ui = createAuthFormUI(form, portal);
  const { refs, state: uiState, popup, setMode } = ui;
  const link = readLinkParams();

  // Trạng thái phiên đăng nhập của luồng (tách khỏi trạng thái hiển thị form)
  const flow = {
    pendingUser: null,
    activeUserId: null,
    manualSignOut: false,
    checkingAuthExpiry: false,
    authExpiredHandled: false,
    resetting: false,
    creatingProfile: false,
  };

  async function localSignOut() {
    flow.manualSignOut = true;
    try {
      await sb.auth.signOut({ scope: 'local' });
    } finally {
      flow.manualSignOut = false;
    }
  }

  function resetPendingState() {
    flow.pendingUser = null;
    uiState.needPassword = false;
    flow.resetting = false;
  }

  function enterPortal(user, profile) {
    const authUser = buildAuthUser(user, profile);
    flow.activeUserId = user.id;
    window.dispatchEvent(new CustomEvent('kv:auth', { detail: authUser }));
    ui.clearPasswords();
    setMode('welcome');
    resetPendingState();
    setRecoveryFlag(false);

    // Đồng bộ đăng ký Web Push với tài khoản vừa đăng nhập (best-effort)
    syncDevicePushAccount(sb, user.id).catch(() => {});

    if (portal && typeof portal.loginFromAuth === 'function') {
      portal.loginFromAuth(authUser);
    } else if (window.KV_APP && typeof window.KV_APP.login === 'function') {
      window.KV_APP.login(authUser.name);
    }
  }

  function promptProfileStep(user, presetName = '') {
    flow.pendingUser = user;
    uiState.needPassword = user.app_metadata?.provider === 'google';
    portal?.showLoginStep?.();
    refs.nameEl.value = String(presetName || '').slice(0, 30);
    setMode('profile');
  }

  async function createProfile(user, rawName) {
    if (flow.creatingProfile) return;
    const cleanName = (rawName || '').trim();
    if (cleanName.length < 2 || cleanName.length > 30) {
      portal?.showLoginStep?.();
      if (uiState.mode !== 'profile' && uiState.mode !== 'signup') setMode('profile');
      ui.setFieldError('name', cleanName ? '2-30 ký tự' : 'Chưa nhập tên');
      ui.focusFirstInvalid(['name']);
      return;
    }
    flow.creatingProfile = true;
    try {
      const { data, error } = await sb
        .from('profiles')
        .insert({ id: user.id, display_name: cleanName })
        .select(PROFILE_COLS)
        .single();

      if (!error) {
        return enterPortal(user, data || { display_name: cleanName, role: 'user' });
      }
      if (error.code === '23505') {
        // Kiểm tra lại hồ sơ của chính user này đã tồn tại chưa (tránh báo nhầm trùng tên khi bấm gửi lặp)
        const { data: existingProfile } = await sb
          .from('profiles')
          .select(PROFILE_COLS)
          .eq('id', user.id)
          .maybeSingle();
        if (existingProfile) return enterPortal(user, existingProfile);
        flow.pendingUser = user;
        refs.nameEl.value = cleanName;
        portal?.showLoginStep?.();
        setMode('profile');
        ui.setFieldError('name', 'Tên này đã có người dùng');
        ui.focusFirstInvalid(['name']);
        return;
      }
      portal?.showLoginStep?.();
      popup(translateAuthError(error), 3600);
    } finally {
      flow.creatingProfile = false;
    }
  }

  // Tài khoản đã xác thực nhưng chưa có hồ sơ: tự tạo từ tên lúc đăng ký, hoặc hỏi tên hiển thị
  function handleMissingProfile(user) {
    const meta = user.user_metadata || {};
    const signupName = (meta.display_name || '').trim();
    if (user.app_metadata?.provider !== 'google' && signupName.length >= 2 && signupName.length <= 30) {
      return createProfile(user, signupName);
    }
    promptProfileStep(user, meta.display_name || meta.full_name || meta.name || '');
  }

  // Cache cho vào portal ngay, nhưng nếu DB báo chưa có hồ sơ thì phải quay lại bước tạo hồ sơ
  async function verifyCachedProfileAgainstDb(user) {
    try {
      const { data, error } = await sb.from('profiles').select(PROFILE_COLS).eq('id', user.id).maybeSingle();
      if (error || data) return;
      if (flow.activeUserId !== user.id) return;
      clearCachedProfile(user.id);
      flow.activeUserId = null;
      window.dispatchEvent(new CustomEvent('kv:auth', { detail: null }));
      await handleMissingProfile(user);
    } catch {
      // Mất mạng tạm thời: giữ nguyên phiên đã vào portal
    }
  }

  async function afterAuth(user) {
    flow.authExpiredHandled = false;
    const cachedProfile = readCachedProfile(user);
    if (cachedProfile) {
      enterPortal(user, cachedProfile);
      verifyCachedProfileAgainstDb(user);
      return;
    }

    const { data, error } = await sb.from('profiles').select(PROFILE_COLS).eq('id', user.id).maybeSingle();
    if (error) {
      portal?.showLoginStep?.();
      return popup(translateAuthError(error), 3600);
    }
    if (data) return enterPortal(user, data);
    return handleMissingProfile(user);
  }

  function enterResetMode() {
    flow.resetting = true;
    flow.pendingUser = null;
    uiState.needPassword = false;
    setRecoveryFlag(true);
    portal?.showLoginStep?.();
    setMode('reset');
  }

  // ---- Các nhánh submit theo chế độ form ----
  async function submitForgot(email) {
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    if (error) throw error;
    popup('Nếu email tồn tại trên hệ thống, liên kết đặt lại mật khẩu đã được gửi (kiểm tra cả hộp thư rác).', 4000);
    ui.startCooldown(60);
  }

  async function submitVerifyResend() {
    const { error } = await sb.auth.resend({
      type: 'signup',
      email: uiState.verifyEmail,
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) throw error;
    uiState.verifyJustSent = true;
    ui.syncVerifySubtitle();
    popup('Đã gửi lại email xác nhận. Kiểm tra hộp thư đến hoặc thư rác.', 3400);
    ui.startCooldown(60);
  }

  async function submitReset(password) {
    const { data, error } = await sb.auth.updateUser({ password });
    if (error) throw error;
    flow.resetting = false;
    setRecoveryFlag(false);
    portal?.clearModeChosen?.();
    popup('Đã đổi mật khẩu', 2600);
    return afterAuth(data.user);
  }

  async function submitProfile(password, name) {
    if (!flow.pendingUser) return setMode('welcome');
    if (uiState.needPassword) {
      const { error: pwErr } = await sb.auth.updateUser({ password });
      if (pwErr && pwErr.code !== 'same_password' && !/different from the old/i.test(pwErr.message || '')) throw pwErr;
    }
    return createProfile(flow.pendingUser, name);
  }

  async function submitSignin(email, password) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message || '')) {
        uiState.verifyEmail = email;
        uiState.verifyJustSent = false;
        refs.passEl.value = '';
        setMode('verify', { animate: true });
        return popup('Email chưa xác nhận. Hãy mở thư hoặc bấm gửi lại.', 3600);
      }
      throw error;
    }
    portal?.clearModeChosen?.();
    return afterAuth(data.user);
  }

  async function submitSignup(email, password, name) {
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: { data: { display_name: name }, emailRedirectTo: window.location.origin },
    });
    if (error) throw error;
    if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
      ui.setFieldError('email', 'Email đã có tài khoản');
      ui.focusFirstInvalid(['email']);
      popup('Nếu bạn từng đăng nhập bằng Google, hãy dùng Google hoặc Quên mật khẩu.', 4000);
      return;
    }
    if (!data.session) {
      uiState.verifyEmail = email;
      uiState.verifyJustSent = true;
      ui.clearPasswords();
      setMode('verify', { animate: true });
      ui.startCooldown(60);
      return popup('Đã gửi email xác nhận. Kiểm tra hộp thư đến hoặc thư rác.', 3400);
    }
    portal?.clearModeChosen?.();
    await createProfile(data.user, name);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const { mode } = uiState;
    if (mode === 'welcome' || refs.submitBtn.disabled) return;
    if (!ui.validateCurrentForm()) return;

    const email = refs.emailEl.value.trim();
    const password = refs.passEl.value;
    const name = refs.nameEl.value.trim();

    refs.submitBtn.disabled = true;
    try {
      if (mode === 'forgot') return await submitForgot(email);
      if (mode === 'verify') return await submitVerifyResend();
      if (mode === 'reset') return await submitReset(password);
      if (mode === 'profile') return await submitProfile(password, name);
      if (mode === 'signin') return await submitSignin(email, password);
      await submitSignup(email, password, name);
    } catch (err) {
      ui.reportAuthError(err);
    } finally {
      refs.submitBtn.disabled = ui.isCooling();
    }
  }

  async function handleToggle() {
    const { toggleBtn, emailEl, nameEl } = refs;
    if (toggleBtn.disabled) return;
    const { mode } = uiState;
    if (mode === 'profile' || mode === 'reset') {
      toggleBtn.disabled = true;
      try {
        await localSignOut();
      } finally {
        toggleBtn.disabled = false;
      }
      resetPendingState();
      setRecoveryFlag(false);
      return setMode('welcome', { animate: true });
    }
    if (mode === 'forgot' || mode === 'verify') {
      setMode('signin', { animate: true });
      if (!emailEl.value.trim()) emailEl.focus();
      return;
    }
    if (mode === 'welcome') {
      setMode('signup', { animate: true });
      nameEl.focus();
      return;
    }
    if (mode === 'signup') setMode('welcome', { animate: true });
  }

  async function handleGoogleClick() {
    savePendingDeepRoute(window.__kvInitialRoute);
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (error) popup(translateAuthError(error), 3600);
  }

  function bindFormEvents() {
    refs.emailEntryBtn?.addEventListener('click', () => {
      setMode('signin', { animate: true });
      refs.emailEl.focus();
    });
    refs.backAuthBtn?.addEventListener('click', () => setMode('welcome', { animate: true }));
    form.addEventListener('submit', handleSubmit);
    refs.toggleBtn.addEventListener('click', handleToggle);
    refs.forgotBtn.addEventListener('click', () => {
      setMode('forgot', { animate: true });
      if (!refs.emailEl.value.trim()) refs.emailEl.focus();
    });
    refs.googleBtn?.addEventListener('click', handleGoogleClick);
  }

  function installAuthBridge() {
    window.KV_AUTH = {
      async signOut() {
        portal?.clearModeChosen?.();
        setRecoveryFlag(false);
        flow.activeUserId = null;
        await localSignOut();
      },
      fetchMyContributions: (userId) => fetchMyContributions(sb, userId),
      fetchMyStarStats: (userId) => fetchMyStarStats(sb, userId),
    };
  }

  async function verifyAndRecoverExpiredSession() {
    if (flow.checkingAuthExpiry || flow.authExpiredHandled || flow.manualSignOut || flow.resetting) return;
    flow.checkingAuthExpiry = true;
    try {
      const { data: sData } = await sb.auth.getSession();
      let sessionDead = !sData?.session?.access_token;

      if (!sessionDead) {
        const { data: uData, error: uErr } = await sb.auth.getUser();
        if (uData?.user) return;
        const status = Number(uErr?.status || 0);
        const msg = String(uErr?.message || '');
        const isNetworkIssue =
          status >= 500 ||
          uErr?.name === 'AuthRetryableFetchError' ||
          /failed to fetch|networkerror|load failed/i.test(msg);
        if (isNetworkIssue) return;
        sessionDead = true;
      }

      if (!sessionDead) return;
      flow.authExpiredHandled = true;
      popup('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.', 4200);
      flow.manualSignOut = true;
      try {
        await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      } finally {
        flow.manualSignOut = false;
      }
      flow.activeUserId = null;
      window.dispatchEvent(new CustomEvent('kv:auth', { detail: null }));
      portal?.clearModeChosen?.();
      window.setTimeout(() => portal?.onRemoteSignOut?.(), 950);
    } catch {
      // Không đăng xuất nhầm khi mất mạng tạm thời
    } finally {
      flow.checkingAuthExpiry = false;
    }
  }

  function bindAuthStateEvents() {
    window.addEventListener('kv:auth-expired', () => {
      verifyAndRecoverExpiredSession();
    });

    sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        flow.activeUserId = null;
        window.dispatchEvent(new CustomEvent('kv:auth', { detail: null }));
        portal?.clearModeChosen?.();
        if (!flow.manualSignOut) portal?.onRemoteSignOut?.();
      }
      // Liên kết khôi phục vừa bấm, hoặc reload khi đang trong phiên PASSWORD_RECOVERY chưa đổi mật khẩu
      if (event === 'PASSWORD_RECOVERY' && (link.cameFromLink || hasRecoveryFlag())) enterResetMode();
    });
  }

  async function handleEmailLinkOnStartup() {
    cleanUrl();
    try {
      const { data, error } = await sb.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
      if (error) throw error;
      if (!data?.user) throw new Error('Liên kết không hợp lệ');
      portal?.clearModeChosen?.();
      if (link.type === 'recovery') return enterResetMode();
      return await afterAuth(data.user);
    } catch (err) {
      const isRecovery = link.type === 'recovery';
      setMode(isRecovery ? 'forgot' : 'signin');
      portal?.showLoginStep?.();
      const hint = isRecovery ? 'Nhập email để nhận liên kết mới.' : 'Đăng nhập để nhận lại thư xác nhận.';
      return popup(`${translateAuthError(err)} ${hint}`, 4200);
    }
  }

  function startupErrorMessage() {
    if (!link.hasError) return '';
    return link.errorCode === 'otp_expired'
      ? 'Liên kết đã hết hạn hoặc đã được sử dụng. Hãy gửi yêu cầu mới.'
      : 'Đăng nhập không thành công, hãy thử lại.';
  }

  // Khôi phục phiên đăng nhập hiện có, hoặc xử lý liên kết người dùng vừa bấm từ email / Google
  async function restoreSessionOnStartup() {
    if (link.tokenHash && OTP_TYPES.includes(link.type)) return handleEmailLinkOnStartup();

    const startupError = startupErrorMessage();
    if (link.hasError) cleanUrl();

    try {
      const { data: { session } } = await sb.auth.getSession();
      if (flow.resetting) {
        if (link.hasOAuthCode) cleanUrl();
        return;
      }
      if (link.hasOAuthCode) {
        portal?.clearModeChosen?.();
        cleanUrl();
      }
      if (session?.user) {
        // Reload khi đang trong phiên khôi phục mật khẩu: vẫn bắt buộc đặt mật khẩu mới
        if (hasRecoveryFlag()) return enterResetMode();
        return await afterAuth(session.user);
      }
      portal?.endBoot?.();
      if (startupError) popup(startupError, 4000);
      else if (link.hasOAuthCode) {
        popup('Không thể hoàn tất đăng nhập. Hãy mở liên kết trên cùng trình duyệt đã gửi yêu cầu.', 4200);
      }
    } catch (err) {
      portal?.endBoot?.();
      popup(translateAuthError(err), 3800);
    }
  }

  bindFormEvents();
  installAuthBridge();
  bindAuthStateEvents();
  restoreSessionOnStartup();

  return { ui, afterAuth, verifyAndRecoverExpiredSession };
}
