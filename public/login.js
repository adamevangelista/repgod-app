document.addEventListener('DOMContentLoaded', () => {
    const api = window.api;
    const form = document.getElementById('login-form');
    const emailInput = document.getElementById('email');
    const passInput = document.getElementById('password');
    const messageArea = document.getElementById('message-area');
    const submitBtn = document.getElementById('login-btn');

    function showError(text) {
        messageArea.textContent = text;
        messageArea.className = 'form-message form-message-error';
    }

    api.get('/api/me', { noRedirect: true })
        .then(user => { window.cacheUser(user); window.location.replace('/dashboard'); })
        .catch(() => {});

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        messageArea.textContent = '';
        messageArea.className = 'form-message';
        const email = emailInput.value.trim();
        const password = passInput.value;
        if (!email || !password) {
            showError('Enter your email and password.');
            return;
        }
        submitBtn.disabled = true;
        try {
            const user = await api.post('/api/auth/login', { email, password });
            window.cacheUser(user);
            window.location.href = '/dashboard';
        } catch (err) {
            showError(err.status === 401 ? 'Wrong email or password.' : err.message);
            submitBtn.disabled = false;
        }
    });
});
