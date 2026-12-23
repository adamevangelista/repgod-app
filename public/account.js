document.addEventListener('DOMContentLoaded', async () => {
    const api = window.api;

    const unitButtons = [...document.querySelectorAll('.segmented-btn')];

    document.querySelectorAll('.export-link').forEach(link => {
        const base = link.getAttribute('href').split('?')[0];
        const setHref = () => { link.href = `${base}?today=${api.today()}`; };
        setHref();
        link.addEventListener('click', setHref);
    });
    const unitsMessage = document.getElementById('units-message');
    const emailEl = document.getElementById('account-email');
    const usernameField = document.getElementById('password-username');

    const passwordForm = document.getElementById('password-form');
    const currentPassword = document.getElementById('current-password');
    const newPassword = document.getElementById('new-password');
    const confirmPassword = document.getElementById('confirm-password');
    const passwordMessage = document.getElementById('password-message');
    const passwordBtn = document.getElementById('password-btn');

    const deleteForm = document.getElementById('delete-form');
    const deletePassword = document.getElementById('delete-password');
    const deleteConfirm = document.getElementById('delete-confirm');
    const deleteMessage = document.getElementById('delete-message');
    const deleteBtn = document.getElementById('delete-btn');

    function setMessage(el, text, kind = 'error') {
        if (!el) return;
        el.textContent = text || '';
        el.className = text ? `form-message form-message-${kind}` : 'form-message';
    }

    function showUnit(unit) {
        unitButtons.forEach(b => {
            const on = b.dataset.unit === unit;
            b.classList.toggle('active', on);
            b.setAttribute('aria-checked', on ? 'true' : 'false');
            b.tabIndex = on ? 0 : -1;
        });
    }

    let saving = false;
    async function chooseUnit(unit) {
        if (saving || unit === window.currentUnit()) {
            showUnit(window.currentUnit());
            return;
        }
        saving = true;
        showUnit(unit);
        setMessage(unitsMessage, 'Saving…', 'success');
        try {
            const user = await api.put('/api/me/settings', { unit });
            window.cacheUser(user);
            showUnit(user.unit);
            setMessage(unitsMessage, user.unit === 'kg' ? 'Weights now show in kilograms.' : 'Weights now show in pounds.', 'success');
        } catch (e) {
            showUnit(window.currentUnit());
            setMessage(unitsMessage, e.message);
        } finally {
            saving = false;
        }
    }

    unitButtons.forEach((b, i) => {
        b.addEventListener('click', () => chooseUnit(b.dataset.unit));
        b.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = unitButtons[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : unitButtons.length - 1)) % unitButtons.length];
                next.focus();
                chooseUnit(next.dataset.unit);
            }
        });
    });

    if (passwordForm) {
        passwordForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            setMessage(passwordMessage, '');
            [currentPassword, newPassword, confirmPassword].forEach(el => el.classList.remove('input-invalid'));
            if (!currentPassword.value) {
                currentPassword.classList.add('input-invalid');
                setMessage(passwordMessage, 'Enter your current password.');
                return;
            }
            if (newPassword.value.length < 8) {
                newPassword.classList.add('input-invalid');
                setMessage(passwordMessage, 'The new password needs at least 8 characters.');
                return;
            }
            if (newPassword.value !== confirmPassword.value) {
                confirmPassword.classList.add('input-invalid');
                setMessage(passwordMessage, 'The new passwords don’t match.');
                return;
            }
            passwordBtn.disabled = true;
            try {
                await api.put('/api/me/password', { current_password: currentPassword.value, new_password: newPassword.value });
                passwordForm.reset();
                setMessage(passwordMessage, 'Password changed. Other devices have been logged out.', 'success');
            } catch (err) {
                if (err.status === 403) currentPassword.classList.add('input-invalid');
                setMessage(passwordMessage, err.message);
            } finally {
                passwordBtn.disabled = false;
            }
        });
        passwordForm.addEventListener('input', (e) => {
            if (e.target && e.target.classList) e.target.classList.remove('input-invalid');
        });
    }

    function updateDeleteButton() {
        if (deleteBtn) deleteBtn.disabled = !(deletePassword.value && deleteConfirm.value.trim() === 'DELETE');
    }

    if (deleteForm) {
        deletePassword.addEventListener('input', updateDeleteButton);
        deleteConfirm.addEventListener('input', updateDeleteButton);
        deleteForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            setMessage(deleteMessage, '');
            if (deleteConfirm.value.trim() !== 'DELETE') {
                setMessage(deleteMessage, 'Type DELETE in capital letters to confirm.');
                return;
            }
            if (!deletePassword.value) {
                setMessage(deleteMessage, 'Enter your password.');
                return;
            }
            deleteBtn.disabled = true;
            try {
                await api.del('/api/me', { body: { password: deletePassword.value }, noRedirect: true });
                try {
                    Object.keys(localStorage).filter(k => /^repgod/.test(k)).forEach(k => localStorage.removeItem(k));
                } catch (err) {}
                window.clearCachedUser();
                api.flash('Your account has been deleted.');
                window.location.replace('/signup');
            } catch (err) {
                deleteBtn.disabled = false;
                setMessage(deleteMessage, err.message);
            }
        });
    }

    showUnit(window.currentUnit());
    const user = await window.repgodUser;
    if (!user) return;
    showUnit(user.unit === 'kg' ? 'kg' : 'lb');
    if (emailEl) emailEl.textContent = user.email ? `Signed in as ${user.email}` : '';
    if (usernameField && user.email) usernameField.value = user.email;
});
