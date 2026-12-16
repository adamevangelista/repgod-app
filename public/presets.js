window.initPresetManager = function ({ onChange } = {}) {
    const listEl = document.getElementById('existing-presets-list');
    const nameInput = document.getElementById('new-preset-name');
    const exInput = document.getElementById('new-preset-exercises');
    const saveBtn = document.getElementById('create-preset-btn');
    const cancelBtn = document.getElementById('cancel-edit-btn');
    const editIdInput = document.getElementById('edit-preset-id');

    function resetForm() {
        if (nameInput) nameInput.value = '';
        if (exInput) exInput.value = '';
        if (editIdInput) editIdInput.value = '';
        if (saveBtn) {
            saveBtn.textContent = 'Create Preset';
            saveBtn.classList.remove('btn-primary');
            saveBtn.classList.add('btn-secondary');
        }
        if (cancelBtn) cancelBtn.style.display = 'none';
    }

    function startEdit(preset) {
        nameInput.value = preset.name;
        exInput.value = preset.exercises.join(', ');
        editIdInput.value = String(preset.id);
        saveBtn.textContent = 'Update Preset';
        saveBtn.classList.remove('btn-secondary');
        saveBtn.classList.add('btn-primary');
        if (cancelBtn) cancelBtn.style.display = 'block';
        nameInput.focus();
    }

    function render(presets) {
        if (!listEl) return;
        listEl.replaceChildren();
        if (presets.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'muted-text';
            empty.textContent = 'No custom presets yet.';
            listEl.appendChild(empty);
            return;
        }
        presets.forEach(p => {
            const row = document.createElement('div');
            row.className = 'preset-item-row';

            const label = document.createElement('span');
            const strong = document.createElement('strong');
            strong.textContent = p.name;
            label.appendChild(strong);

            const actions = document.createElement('div');
            actions.className = 'preset-actions';
            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'edit-preset-btn';
            editBtn.textContent = 'Edit';
            editBtn.addEventListener('click', () => startEdit(p));

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'delete-preset-btn';
            delBtn.setAttribute('aria-label', `Delete ${p.name}`);
            delBtn.textContent = '×';
            delBtn.addEventListener('click', async () => {
                if (!confirm(`Delete the "${p.name}" preset?`)) return;
                try {
                    await window.api.del(`/api/presets/${p.id}`);
                    if (editIdInput && editIdInput.value === String(p.id)) resetForm();
                    await load();
                } catch (e) { window.api.toast(e.message, 'error'); }
            });

            actions.append(editBtn, delBtn);
            row.append(label, actions);
            listEl.appendChild(row);
        });
    }

    async function load() {
        try {
            const presets = await window.api.get('/api/presets');
            render(presets);
            if (onChange) onChange(presets);
            return presets;
        } catch (e) {
            if (e.status !== 401) window.api.toast(e.message, 'error');
            return [];
        }
    }

    if (cancelBtn) cancelBtn.addEventListener('click', resetForm);

    if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
            const name = nameInput.value.trim();
            const exercises = exInput.value.split(',').map(s => s.trim()).filter(Boolean);
            if (!name || exercises.length === 0) {
                window.api.toast('Give the preset a name and at least one exercise.', 'error');
                return;
            }
            const editId = editIdInput ? editIdInput.value : '';
            try {
                if (editId) await window.api.put(`/api/presets/${editId}`, { name, exercises });
                else await window.api.post('/api/presets', { name, exercises });
                resetForm();
                await load();
                window.api.toast(editId ? 'Preset updated' : 'Preset created');
            } catch (e) { window.api.toast(e.message, 'error'); }
        });
    }

    return { load, reset: resetForm };
};

window.initSettingsModal = function ({ onOpen, onClose } = {}) {
    const fab = document.getElementById('settings-fab');
    const modal = document.getElementById('settings-modal');
    const closeBtn = document.getElementById('close-modal-btn');
    if (!fab || !modal) return;
    const close = () => {
        modal.style.display = 'none';
        if (onClose) onClose();
    };
    fab.addEventListener('click', () => {
        modal.style.display = 'flex';
        if (onOpen) onOpen();
    });
    if (closeBtn) closeBtn.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
};
