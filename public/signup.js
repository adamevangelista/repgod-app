document.addEventListener('DOMContentLoaded', () => {
    const api = window.api;
    const form = document.getElementById('signup-form');
    const messageArea = document.getElementById('message-area');
    const submitBtn = document.getElementById('signup-btn');
    const codeGroup = document.getElementById('signup-code-group');
    const codeInput = document.getElementById('signup-code');
    let codeRequired = false;

    function showMessage(text, kind = 'error') {
        messageArea.textContent = text;
        messageArea.className = `form-message form-message-${kind}`;
    }

    api.get('/api/config', { noRedirect: true })
        .then(cfg => {
            codeRequired = !!(cfg && cfg.signup_code_required);
            codeGroup.hidden = !codeRequired;
        })
        .catch(() => {});

    const value = id => document.getElementById(id).value.trim();

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        messageArea.textContent = '';
        messageArea.className = 'form-message';

        const payload = {
            first_name: value('fname'),
            last_name: value('lname'),
            email: value('email'),
            password: document.getElementById('password').value
        };
        const height = value('height');
        const weight = value('weight');
        if (height) payload.height = height;
        if (weight) {
            payload.weight = Number(weight);
            payload.date = api.today();
        }
        if (codeRequired) payload.signup_code = codeInput.value.trim();

        if (!payload.first_name || !payload.last_name || !payload.email) {
            showMessage('First name, last name and email are required.');
            return;
        }
        if (payload.password.length < 8) {
            showMessage('Password must be at least 8 characters.');
            return;
        }
        if (weight && (!Number.isFinite(payload.weight) || payload.weight <= 0)) {
            showMessage('Body weight must be more than 0, or leave it empty.');
            return;
        }
        if (codeRequired && !payload.signup_code) {
            showMessage('Enter the signup code you were given.');
            return;
        }

        submitBtn.disabled = true;
        try {
            const user = await api.post('/api/auth/signup', payload);
            window.cacheUser(user);
            try {
                await api.get('/api/me', { noRedirect: true });
            } catch (err) {
                const loggedIn = await api.post('/api/auth/login', { email: payload.email, password: payload.password });
                window.cacheUser(loggedIn);
            }
            showMessage('Account created! Taking you in…', 'success');
            window.location.href = '/dashboard';
        } catch (err) {
            if (err.status === 403 && !codeRequired) {
                codeRequired = true;
                codeGroup.hidden = false;
                codeInput.focus();
            }
            showMessage(err.message);
            submitBtn.disabled = false;
        }
    });
});
