// FHRYDL MARKET — Controller UI Autentikasi Terpisah (Login, Register, Forgot, Reset, Verify)
(function () {
  let pendingVerifyEmail = '';
  let resendCooldownTimer = null;
  let callbackHandled = false;

  const AUTH_PANEL_MAP = {
    login: 'auth-panel-login',
    register: 'auth-panel-register',
    forgot: 'auth-panel-forgot',
    'reset-password': 'auth-panel-reset',
    'verify-email': 'auth-panel-verify'
  };

  function el(id) {
    return document.getElementById(id);
  }

  function refreshIconsSafe() {
    if (typeof window.refreshIcons === 'function') {
      window.refreshIcons();
    } else if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function setAlert(id, type, message, actionHtml) {
    const box = el(id);
    if (!box) return;
    if (!message) {
      box.className = 'auth-alert hidden';
      box.innerHTML = '';
      return;
    }
    const iconName = type === 'ok'
      ? 'check-circle-2'
      : type === 'warn'
        ? 'alert-triangle'
        : type === 'info'
          ? 'info'
          : 'alert-circle';

    box.className = `auth-alert ${type}`;
    box.innerHTML = `
      <i data-lucide="${iconName}" class="auth-alert-icon"></i>
      <div class="auth-alert-body">
        <div>${escapeHtml(message)}</div>
        ${actionHtml ? `<div class="auth-alert-actions">${actionHtml}</div>` : ''}
      </div>
    `;
    refreshIconsSafe();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showAuthPanel(route) {
    const targetId = AUTH_PANEL_MAP[route] || AUTH_PANEL_MAP.login;
    Object.values(AUTH_PANEL_MAP).forEach((panelId) => {
      const node = el(panelId);
      if (node) node.classList.toggle('hidden', panelId !== targetId);
    });
    refreshIconsSafe();
  }

  function updateAuthNotice(authParam) {
    if (authParam === 'required') {
      setAlert('loginMsg', 'warn', 'Silakan login terlebih dahulu untuk mengakses dashboard.');
    } else if (authParam === 'expired') {
      setAlert('loginMsg', 'err', 'Sesi kamu telah berakhir. Silakan masuk kembali.');
    } else if (authParam === 'verified') {
      setAlert('loginMsg', 'ok', 'Email berhasil diverifikasi! Silakan login untuk mulai.');
    } else if (authParam === 'password-updated') {
      setAlert('loginMsg', 'ok', 'Password berhasil diperbarui! Silakan masuk dengan password barumu.');
    } else {
      setAlert('loginMsg', '', '');
    }
  }

  function setButtonLoading(btn, isLoading, loadingText, defaultHtml) {
    if (!btn) return;
    if (isLoading) {
      btn.dataset.defaultHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span class="auth-spinner sm" aria-hidden="true"></span><span>${escapeHtml(loadingText)}</span>`;
    } else {
      btn.disabled = false;
      btn.innerHTML = defaultHtml || btn.dataset.defaultHtml || btn.innerHTML;
      refreshIconsSafe();
    }
  }

  function togglePassword(inputId, btn) {
    const input = el(inputId);
    if (!input) return;
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    if (btn) {
      btn.setAttribute('aria-label', isHidden ? 'Sembunyikan password' : 'Lihat password');
      btn.innerHTML = `<i data-lucide="${isHidden ? 'eye-off' : 'eye'}"></i>`;
      refreshIconsSafe();
    }
  }

  function evaluatePasswordStrength(pw) {
    if (!pw) return { level: '', label: '' };
    let score = 0;
    if (pw.length >= 6) score++;
    if (pw.length >= 10) score++;
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
    if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score++;
    if (score <= 1) return { level: 'weak', label: 'Lemah' };
    if (score === 2) return { level: 'fair', label: 'Cukup' };
    if (score === 3) return { level: 'good', label: 'Baik' };
    return { level: 'strong', label: 'Kuat' };
  }

  function updateStrengthMeter(inputId, meterId) {
    const input = el(inputId);
    const meter = el(meterId);
    if (!input || !meter) return;
    const res = evaluatePasswordStrength(input.value);
    if (!res.level) {
      meter.className = 'auth-pw-meter hidden';
      return;
    }
    meter.className = `auth-pw-meter ${res.level}`;
    const label = meter.querySelector('.auth-pw-label');
    if (label) label.textContent = res.label;
  }

  function renderVerifyState(state) {
    const badge = el('verifyBadge');
    const title = el('verifyTitle');
    const desc = el('verifyDesc');
    const emailChip = el('verifyEmailChip');
    const actions = el('verifyActions');
    const alertBox = el('verifyMsg');

    if (alertBox) setAlert('verifyMsg', '', '');

    if (emailChip) {
      if (state.email) {
        emailChip.classList.remove('hidden');
        emailChip.innerHTML = `<i data-lucide="mail" style="width:14px;height:14px"></i><span>${escapeHtml(state.email)}</span>`;
      } else {
        emailChip.classList.add('hidden');
        emailChip.innerHTML = '';
      }
    }

    if (badge) {
      badge.className = `auth-state-badge ${state.badgeClass || ''}`;
      if (state.loading) {
        badge.innerHTML = '<div class="auth-spinner" aria-label="Memproses"></div>';
      } else {
        badge.innerHTML = `<i data-lucide="${state.icon || 'mail-check'}"></i>`;
      }
    }

    if (title) title.textContent = state.title || '';
    if (desc) desc.textContent = state.desc || '';
    if (actions) actions.innerHTML = state.actionsHtml || '';

    refreshIconsSafe();
  }

  function startResendCooldown(btnId, seconds = 60) {
    const btn = el(btnId);
    if (!btn) return;
    if (resendCooldownTimer) clearInterval(resendCooldownTimer);
    let left = seconds;
    btn.disabled = true;
    btn.textContent = `Kirim Ulang Email (${left}d)`;
    resendCooldownTimer = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(resendCooldownTimer);
        resendCooldownTimer = null;
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="refresh-cw"></i><span>Kirim Ulang Email Verifikasi</span>';
        refreshIconsSafe();
      } else {
        btn.textContent = `Kirim Ulang Email (${left}d)`;
      }
    }, 1000);
  }

  async function handleResendEmail(emailOverride) {
    const targetEmail = (emailOverride || pendingVerifyEmail || '').trim();
    if (!targetEmail) {
      setAlert('verifyMsg', 'warn', 'Masukkan email di halaman Buat Akun atau Login untuk mengirim ulang verifikasi.');
      return;
    }
    try {
      await window.FHRYDL_AUTH.resendConfirmation(targetEmail);
      setAlert('verifyMsg', 'ok', `Email verifikasi baru telah dikirim ke ${targetEmail}. Cek kotak masuk atau folder spam.`);
      startResendCooldown('btnResendVerify', 60);
    } catch (err) {
      setAlert('verifyMsg', 'err', window.FHRYDL_AUTH.translateAuthError(err));
    }
  }

  async function handleGoogleLogin(btn) {
    const alertId = btn && btn.closest('#auth-panel-register') ? 'registerMsg' : 'loginMsg';
    setAlert(alertId, '', '');
    setButtonLoading(btn, true, 'Menghubungkan ke Google...');
    try {
      await window.FHRYDL_AUTH.signInWithGoogle();
    } catch (err) {
      setButtonLoading(btn, false);
      setAlert(alertId, 'err', window.FHRYDL_AUTH.translateAuthError(err));
    }
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    const email = (el('loginEmail')?.value || '').trim();
    const password = el('loginPassword')?.value || '';
    const btn = el('loginSubmitBtn');

    setAlert('loginMsg', '', '');
    if (!email || !password) {
      setAlert('loginMsg', 'err', 'Email dan password wajib diisi.');
      return;
    }

    setButtonLoading(btn, true, 'Memeriksa akun...');
    try {
      await window.FHRYDL_AUTH.signInWithEmail(email, password);
      window.navigateTo('dashboard');
    } catch (err) {
      const msg = window.FHRYDL_AUTH.translateAuthError(err);
      const isUnconfirmed = String(err?.message || '').toLowerCase().includes('email not confirmed');
      if (isUnconfirmed) {
        pendingVerifyEmail = email;
        setAlert(
          'loginMsg',
          'warn',
          msg,
          `<button type="button" class="auth-mini-btn" onclick="window.FHRYDL_AUTH_UI.resend('${escapeHtml(email)}')">Kirim Ulang Verifikasi</button>`
        );
      } else {
        setAlert('loginMsg', 'err', msg);
      }
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function handleRegisterSubmit(e) {
    e.preventDefault();
    const name = (el('regName')?.value || '').trim();
    const email = (el('regEmail')?.value || '').trim();
    const password = el('regPassword')?.value || '';
    const confirmPw = el('regPasswordConfirm')?.value || '';
    const agreed = Boolean(el('regTerms')?.checked);
    const btn = el('regSubmitBtn');

    setAlert('registerMsg', '', '');

    if (!name || name.length < 2) {
      setAlert('registerMsg', 'err', 'Nama lengkap wajib diisi (minimal 2 karakter).');
      return;
    }
    if (!email) {
      setAlert('registerMsg', 'err', 'Alamat email wajib diisi.');
      return;
    }
    if (password.length < 6) {
      setAlert('registerMsg', 'err', 'Password minimal harus 6 karakter.');
      return;
    }
    if (password !== confirmPw) {
      setAlert('registerMsg', 'err', 'Konfirmasi password tidak cocok.');
      return;
    }
    if (!agreed) {
      setAlert('registerMsg', 'warn', 'Centang persetujuan Syarat & Ketentuan untuk melanjutkan.');
      return;
    }

    setButtonLoading(btn, true, 'Membuat akun...');
    try {
      const data = await window.FHRYDL_AUTH.signUpWithEmail(name, email, password);

      if (data && data.session && data.session.access_token) {
        window.navigateTo('dashboard');
        return;
      }

      pendingVerifyEmail = email;
      window.navigateTo('verify-email');
      renderVerifyState({
        badgeClass: 'mail',
        icon: 'mail-check',
        title: 'Cek Email Kamu',
        desc: 'Kami telah mengirim link verifikasi ke alamat email berikut. Klik link tersebut untuk mengaktifkan akun FHRYDL MARKET kamu. Jangan lupa cek folder Spam / Promosi jika belum masuk.',
        email,
        actionsHtml: `
          <button type="button" class="auth-submit amber" id="btnResendVerify" onclick="window.FHRYDL_AUTH_UI.resend()">
            <i data-lucide="refresh-cw"></i><span>Kirim Ulang Email Verifikasi</span>
          </button>
          <a class="auth-submit secondary" href="#login" onclick="return navigateTo('login', null, event)" style="text-decoration:none">
            <i data-lucide="log-in"></i><span>Kembali ke Halaman Login</span>
          </a>
        `
      });
      startResendCooldown('btnResendVerify', 45);
    } catch (err) {
      setAlert('registerMsg', 'err', window.FHRYDL_AUTH.translateAuthError(err));
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function handleForgotSubmit(e) {
    e.preventDefault();
    const email = (el('forgotEmail')?.value || '').trim();
    const btn = el('forgotSubmitBtn');

    setAlert('forgotMsg', '', '');
    if (!email) {
      setAlert('forgotMsg', 'err', 'Masukkan alamat email yang terdaftar.');
      return;
    }

    setButtonLoading(btn, true, 'Mengirim link reset...');
    try {
      await window.FHRYDL_AUTH.sendPasswordReset(email);
      setAlert(
        'forgotMsg',
        'ok',
        `Link reset password sudah dikirim ke ${email}. Buka email kamu lalu klik link untuk membuat password baru.`
      );
    } catch (err) {
      setAlert('forgotMsg', 'err', window.FHRYDL_AUTH.translateAuthError(err));
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function handleResetSubmit(e) {
    e.preventDefault();
    const newPw = el('resetPassword')?.value || '';
    const confirmPw = el('resetPasswordConfirm')?.value || '';
    const btn = el('resetSubmitBtn');

    setAlert('resetMsg', '', '');
    if (newPw.length < 6) {
      setAlert('resetMsg', 'err', 'Password baru minimal harus 6 karakter.');
      return;
    }
    if (newPw !== confirmPw) {
      setAlert('resetMsg', 'err', 'Konfirmasi password baru tidak cocok.');
      return;
    }

    setButtonLoading(btn, true, 'Menyimpan password...');
    try {
      await window.FHRYDL_AUTH.updatePassword(newPw);
      window.FHRYDL_AUTH.clearAuthUrlParams('#login');
      window.navigateTo('login', { auth: 'password-updated' });
    } catch (err) {
      setAlert('resetMsg', 'err', window.FHRYDL_AUTH.translateAuthError(err));
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function handleAuthCallbackIfPresent() {
    if (callbackHandled || !window.FHRYDL_AUTH) return false;
    const cb = window.FHRYDL_AUTH.inspectAuthCallback();
    if (!cb.isCallback) return false;

    callbackHandled = true;
    const bootScreen = el('authBootScreen');
    if (bootScreen) bootScreen.classList.add('hidden');

    const vLogin = el('view-login');
    const vApp = el('view-app');
    const vLegal = el('view-legal');
    if (vLogin) vLogin.classList.remove('hidden');
    if (vApp) vApp.classList.add('hidden');
    if (vLegal) vLegal.classList.add('hidden');
    showAuthPanel('verify-email');

    if (cb.error || cb.errorDescription) {
      window.FHRYDL_AUTH.clearAuthUrlParams('#verify-email');
      renderVerifyState({
        badgeClass: 'err',
        icon: 'alert-triangle',
        title: 'Link Tidak Valid atau Kedaluwarsa',
        desc: window.FHRYDL_AUTH.translateAuthError(cb.errorDescription || cb.error),
        actionsHtml: `
          <a class="auth-submit amber" href="#forgot" onclick="return navigateTo('forgot', null, event)" style="text-decoration:none">
            <i data-lucide="key-round"></i><span>Minta Link Reset Baru</span>
          </a>
          <a class="auth-submit secondary" href="#login" onclick="return navigateTo('login', null, event)" style="text-decoration:none">
            <i data-lucide="log-in"></i><span>Kembali ke Halaman Login</span>
          </a>
        `
      });
      return true;
    }

    renderVerifyState({
      loading: true,
      title: 'Memverifikasi Akun...',
      desc: 'Mohon tunggu sebentar, kami sedang memproses link autentikasi kamu.',
      actionsHtml: ''
    });

    try {
      const session = await window.FHRYDL_AUTH.exchangeCallbackSession(cb);
      // FIX: Kenali reset password baik lewat type=recovery, flow=recovery (PKCE), maupun event PASSWORD_RECOVERY
      const isRecovery = cb.type === 'recovery' || cb.flow === 'recovery' || window.FHRYDL_AUTH.getLastAuthEvent() === 'PASSWORD_RECOVERY';
      const isSignupVerify = cb.type === 'signup' || cb.type === 'email' || cb.type === 'email_change';

      if (isRecovery) {
        window.FHRYDL_AUTH.clearAuthUrlParams('#reset-password');
        if (session) {
          showAuthPanel('reset-password');
          setAlert('resetMsg', 'info', 'Silakan masukkan password baru untuk akun kamu.');
        } else {
          renderVerifyState({
            badgeClass: 'err',
            icon: 'alert-triangle',
            title: 'Link Reset Kedaluwarsa',
            desc: 'Sesi pemulihan password tidak ditemukan atau link sudah kedaluwarsa. Silakan ajukan reset ulang.',
            actionsHtml: `
              <a class="auth-submit amber" href="#forgot" onclick="return navigateTo('forgot', null, event)" style="text-decoration:none">
                <i data-lucide="mail"></i><span>Kirim Ulang Link Reset</span>
              </a>
              <a class="auth-submit secondary" href="#login" onclick="return navigateTo('login', null, event)" style="text-decoration:none">
                <i data-lucide="arrow-left"></i><span>Kembali ke Login</span>
              </a>
            `
          });
        }
        return true;
      }

      if (session) {
        window.FHRYDL_AUTH.clearAuthUrlParams('#dashboard');
        if (isSignupVerify) {
          renderVerifyState({
            badgeClass: 'ok',
            icon: 'check-circle-2',
            title: 'Email Berhasil Diverifikasi!',
            desc: 'Akun FHRYDL MARKET kamu sekarang sudah aktif dan siap digunakan. Klik tombol di bawah untuk langsung masuk ke dashboard.',
            email: session.user?.email || '',
            actionsHtml: `
              <a class="auth-submit" href="#dashboard" onclick="return navigateTo('dashboard', null, event)" style="text-decoration:none">
                <i data-lucide="layout-dashboard"></i><span>Masuk ke Dashboard</span>
              </a>
            `
          });
        } else {
          window.navigateTo('dashboard');
        }
        return true;
      }

      window.FHRYDL_AUTH.clearAuthUrlParams('#verify-email');
      renderVerifyState({
        badgeClass: 'ok',
        icon: 'check-circle-2',
        title: 'Verifikasi Diproses',
        desc: 'Jika kamu baru saja mengklik link konfirmasi email, silakan login menggunakan email dan password kamu.',
        actionsHtml: `
          <a class="auth-submit" href="#login" onclick="return navigateTo('login', { auth: 'verified' }, event)" style="text-decoration:none">
            <i data-lucide="log-in"></i><span>Lanjut ke Halaman Login</span>
          </a>
        `
      });
      return true;
    } catch (err) {
      window.FHRYDL_AUTH.clearAuthUrlParams('#verify-email');
      renderVerifyState({
        badgeClass: 'err',
        icon: 'alert-triangle',
        title: 'Gagal Memverifikasi Link',
        desc: window.FHRYDL_AUTH.translateAuthError(err),
        actionsHtml: `
          <a class="auth-submit amber" href="#register" onclick="return navigateTo('register', null, event)" style="text-decoration:none">
            <i data-lucide="user-plus"></i><span>Daftar / Coba Lagi</span>
          </a>
          <a class="auth-submit secondary" href="#login" onclick="return navigateTo('login', null, event)" style="text-decoration:none">
            <i data-lucide="log-in"></i><span>Kembali ke Halaman Login</span>
          </a>
        `
      });
      return true;
    }
  }

  window.addEventListener('fhrydl:auth-event', (e) => {
    const ev = e.detail?.event;
    if (ev === 'PASSWORD_RECOVERY') {
      const vLogin = el('view-login');
      const vApp = el('view-app');
      const vLegal = el('view-legal');
      if (vLogin) vLogin.classList.remove('hidden');
      if (vApp) vApp.classList.add('hidden');
      if (vLegal) vLegal.classList.add('hidden');
      showAuthPanel('reset-password');
      setAlert('resetMsg', 'info', 'Silakan masukkan password baru untuk akun kamu.');
    }
  });

  window.FHRYDL_AUTH_UI = {
    showAuthPanel,
    updateAuthNotice,
    togglePassword,
    updateStrengthMeter,
    handleGoogleLogin,
    handleLoginSubmit,
    handleRegisterSubmit,
    handleForgotSubmit,
    handleResetSubmit,
    handleAuthCallbackIfPresent,
    resend: handleResendEmail,
    renderVerifyState
  };

  window.updateAuthNotice = updateAuthNotice;
})();
