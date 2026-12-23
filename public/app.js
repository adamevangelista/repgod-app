document.addEventListener('DOMContentLoaded', async () => {
    const api = window.api;

    const dateInput = document.getElementById('workout-date');
    const form = document.getElementById('workout-form');
    const addExerciseBtn = document.getElementById('add-exercise-btn');
    const exercisesContainer = document.getElementById('exercises-container');
    const datalist = document.getElementById('exercise-list-data');
    const titleInput = document.getElementById('workout-title');
    const presetSelector = document.getElementById('preset-selector');
    const timerDisplay = document.getElementById('timer-display');
    const formMessage = document.getElementById('form-message');
    const saveBtn = document.getElementById('save-workout-btn');
    const deleteWorkoutBtn = document.getElementById('delete-workout-btn');
    const logHeading = document.getElementById('log-heading');
    const backLink = document.getElementById('back-link');
    const presetGroup = document.getElementById('preset-group');

    const editMatch = /^#edit-(\d+)$/.exec(window.location.hash);
    const editId = editMatch ? Number(editMatch[1]) : null;
    let editMissing = false;
    let editLoaded = false;
    let editBase = null;
    let dirty = false;
    let suppressDraft = false;
    let formUnit = window.currentUnit();
    let settingConfirmed = false;

    const LB_PER_KG = 2.20462262;
    const EDIT_DRAFT_PREFIX = 'repgodEditDraft_';
    const EDIT_DRAFT_MAX_AGE = 14 * 24 * 60 * 60 * 1000;

    function convertWeightValue(value, from, to) {
        if (from === to || value === '' || value === null || value === undefined) return value;
        const n = Number(value);
        if (!Number.isFinite(n)) return value;
        const converted = from === 'lb' && to === 'kg' ? n / LB_PER_KG : n * LB_PER_KG;
        return String(Math.round(converted * 100) / 100);
    }

    function normalUnit(u) {
        return u === 'kg' || u === 'lb' ? u : null;
    }

    function fingerprint(d) {
        return JSON.stringify({
            title: String((d && d.title) || ''),
            date: String((d && d.date) || ''),
            exercises: ((d && d.exercises) || []).map(ex => ({
                name: String(ex.name || ''),
                sets: (ex.sets || []).map(st => [String(st.weight ?? ''), String(st.reps ?? '')])
            }))
        });
    }

    function workoutToDraft(workout) {
        return {
            title: workout.title || '',
            date: workout.date || '',
            exercises: (workout.exercises || []).map(ex => ({
                name: ex.name,
                sets: (ex.sets || []).map(st => ({ weight: String(st.weight), reps: String(st.reps) }))
            }))
        };
    }

    function markDirty() {
        dirty = true;
    }

    function readDraft() {
        if (!draftKey) return null;
        try { return JSON.parse(localStorage.getItem(draftKey)); } catch (e) { return null; }
    }

    function cleanOldEditDrafts() {
        try {
            const now = Date.now();
            Object.keys(localStorage).filter(k => k.startsWith(EDIT_DRAFT_PREFIX)).forEach(k => {
                let d = null;
                try { d = JSON.parse(localStorage.getItem(k)); } catch (e) {}
                if (!d || !d.savedAt || now - d.savedAt > EDIT_DRAFT_MAX_AGE) localStorage.removeItem(k);
            });
        } catch (e) {}
    }

    window.addEventListener('hashchange', () => {
        saveDraftNow();
        window.location.reload();
    });

    function keyFor(userId) {
        return editId ? `repgodEditDraft_${userId}_${editId}` : `repgodWorkoutDraft_${userId}`;
    }

    const TIMER_KEY = 'repgodTimerEnd';
    let countdownInterval;
    let lastUsedDuration = parseInt(localStorage.getItem('repgodRestDuration')) || 90;
    let presetsById = new Map();
    let draftTimer = null;
    let restoringDraft = false;
    let draftKey = null;

    if (dateInput) dateInput.value = api.today();

    function setFormMessage(text, kind) {
        if (!formMessage) return;
        formMessage.textContent = text || '';
        formMessage.className = text ? `form-message form-message-${kind || 'error'}` : 'form-message';
    }

    function collectDraft() {
        const exercises = [];
        document.querySelectorAll('.exercise-block').forEach(block => {
            const sets = [];
            block.querySelectorAll('.set-group').forEach(g => {
                const w = g.querySelector('.set-weight');
                const entry = { weight: w.value, reps: g.querySelector('.set-reps').value };
                if (w.dataset.origUnit) {
                    entry.origUnit = w.dataset.origUnit;
                    entry.origValue = w.dataset.origValue;
                }
                sets.push(entry);
            });
            exercises.push({ name: block.querySelector('.ex-name').value, sets });
        });
        const d = {
            title: titleInput ? titleInput.value : '',
            date: dateInput ? dateInput.value : '',
            exercises,
            unit: formUnit,
            savedAt: Date.now()
        };
        if (editId) d.base = editBase;
        return d;
    }

    function draftHasContent(d) {
        if (!d) return false;
        if (d.title && d.title.trim()) return true;
        return (d.exercises || []).some(ex =>
            (ex.name && ex.name.trim()) || (ex.sets || []).some(st => st.weight !== '' || st.reps !== ''));
    }

    function saveDraftNow() {
        if (restoringDraft || !draftKey || suppressDraft) return;
        clearTimeout(draftTimer);
        try {
            const d = collectDraft();
            if (editId) {
                if (!editLoaded || !dirty) return;
                if (fingerprint(d) === editBase) localStorage.removeItem(draftKey);
                else localStorage.setItem(draftKey, JSON.stringify(d));
                return;
            }
            if (draftHasContent(d)) localStorage.setItem(draftKey, JSON.stringify(d));
            else localStorage.removeItem(draftKey);
        } catch (e) { console.error('Could not save draft', e); }
    }

    function saveDraft() {
        clearTimeout(draftTimer);
        draftTimer = setTimeout(saveDraftNow, 300);
    }

    function clearDraft() {
        clearTimeout(draftTimer);
        if (draftKey) localStorage.removeItem(draftKey);
    }

    function resetForm() {
        form.reset();
        exercisesContainer.replaceChildren();
        if (dateInput) dateInput.value = api.today();
        if (presetSelector) presetSelector.value = '';
        const banner = document.getElementById('draft-banner');
        if (banner) banner.remove();
        if (!editId) {
            formUnit = window.currentUnit();
            applyFormUnit();
        }
    }

    function fillForm(d) {
        restoringDraft = true;
        exercisesContainer.replaceChildren();
        if (titleInput) titleInput.value = d.title || '';
        if (dateInput) dateInput.value = d.date || api.today();
        (d.exercises || []).forEach(ex => addExerciseBlock(ex.name || '', ex.sets));
        restoringDraft = false;
    }

    function restoreDraft() {
        const d = readDraft();
        if (!draftHasContent(d)) {
            formUnit = window.currentUnit();
            applyFormUnit();
            return false;
        }
        const draftHasWeights = (d.exercises || []).some(ex => (ex.sets || []).some(s => s.weight !== '' && s.weight !== undefined && s.weight !== null));
        formUnit = (draftHasWeights && normalUnit(d.unit)) || window.currentUnit();
        fillForm(d);
        showDraftBanner();
        applyFormUnit();
        return true;
    }

    function typedWeights() {
        return [...document.querySelectorAll('.set-weight')].some(w => w.value !== '');
    }

    function applyFormUnit() {
        document.querySelectorAll('.exercise-block').forEach(block => {
            block.querySelectorAll('.set-weight').forEach(w => {
                if (!block.dataset.suggestion) w.placeholder = formUnit;
                w.setAttribute('aria-label', `Weight in ${formUnit}`);
            });
        });
        updateUnitNotice();
    }

    function refreshHints() {
        document.querySelectorAll('.exercise-block').forEach(block => {
            delete block.dataset.lookedUp;
            delete block.dataset.suggestion;
            block.querySelectorAll('.set-weight').forEach(w => { w.placeholder = formUnit; });
            const name = block.querySelector('.ex-name').value;
            if (name.trim()) fetchLastPerformance(name, block);
        });
    }

    function removeUnitNotice() {
        const notice = document.getElementById('unit-notice');
        if (notice) notice.remove();
    }

    function updateUnitNotice() {
        const setting = window.currentUnit();
        if (!form || !settingConfirmed || editMissing || (editId && !editLoaded) || formUnit === setting) {
            removeUnitNotice();
            return;
        }
        let notice = document.getElementById('unit-notice');
        if (!notice) {
            notice = document.createElement('div');
            notice.id = 'unit-notice';
            notice.className = 'unit-notice';
            notice.setAttribute('role', 'status');
            const text = document.createElement('span');
            text.className = 'unit-notice-text';
            const button = document.createElement('button');
            button.type = 'button';
            button.id = 'switch-unit-btn';
            button.className = 'btn-secondary';
            button.addEventListener('click', () => switchFormUnit(window.currentUnit()));
            notice.append(text, button);
            form.parentNode.insertBefore(notice, form);
        }
        notice.querySelector('.unit-notice-text').textContent = `This form is in ${formUnit}. Your setting is ${setting}; these weights will be saved as ${formUnit}.`;
        notice.querySelector('#switch-unit-btn').textContent = `Switch this form to ${setting}`;
    }

    async function switchFormUnit(to) {
        if (to === formUnit) {
            updateUnitNotice();
            return;
        }
        if (editId) {
            const changed = dirty && fingerprint(collectDraft()) !== editBase;
            if (changed && !confirm(`Switching to ${to} reloads the saved workout and discards your unsaved changes. Continue?`)) return;
            clearDraft();
            dirty = false;
            const banner = document.getElementById('draft-banner');
            if (banner) banner.remove();
            if (await loadEditWorkout(to)) setFormMessage(`Showing this workout in ${to}.`, 'success');
            return;
        }
        let converted = false;
        document.querySelectorAll('.set-weight').forEach(w => {
            if (w.value === '' && !w.dataset.origUnit) return;
            if (!w.dataset.origUnit) {
                w.dataset.origUnit = formUnit;
                w.dataset.origValue = w.value;
            }
            const origUnit = w.dataset.origUnit;
            const origValue = w.dataset.origValue;
            w.value = to === origUnit ? origValue : convertWeightValue(origValue, origUnit, to);
            converted = true;
        });
        formUnit = to;
        refreshHints();
        applyFormUnit();
        saveDraftNow();
        if (converted) setFormMessage(`Weights converted to ${to}.`, 'success');
    }

    function showDraftBanner(note = '') {
        if (!form || document.getElementById('draft-banner')) return;
        const banner = document.createElement('div');
        banner.id = 'draft-banner';
        banner.className = 'draft-banner';
        const text = document.createElement('span');
        text.textContent = (editId ? 'Restored your unsaved changes.' : 'Restored your unsaved workout.') + note;
        const discard = document.createElement('button');
        discard.type = 'button';
        discard.className = 'btn-tertiary';
        discard.id = 'discard-draft-btn';
        discard.textContent = editId ? 'Undo changes' : 'Start over';
        discard.addEventListener('click', () => {
            if (!confirm(editId ? 'Undo your unsaved changes to this workout?' : 'Discard this unsaved workout?')) return;
            clearDraft();
            dirty = false;
            resetForm();
            if (editId) loadEditWorkout();
        });
        banner.append(text, discard);
        form.parentNode.insertBefore(banner, form);
    }

    function formatDateUS(iso) {
        const [y, m, d] = iso.split('-');
        return `${m}/${d}/${y}`;
    }

    function renumberSets(block) {
        block.querySelectorAll('.set-group').forEach((g, i) => {
            g.querySelector('.set-label').textContent = `Set ${i + 1}`;
        });
    }

    function addSet(block, saved = null) {
        const setsContainer = block.querySelector('.sets-container');
        const row = document.createElement('div');
        row.className = 'set-group';

        const label = document.createElement('span');
        label.className = 'set-label';

        const weight = document.createElement('input');
        weight.type = 'number';
        weight.step = 'any';
        weight.min = '0';
        weight.inputMode = 'decimal';
        weight.className = 'set-weight';
        weight.placeholder = block.dataset.suggestion || formUnit;
        weight.setAttribute('aria-label', `Weight in ${formUnit}`);

        const times = document.createElement('span');
        times.className = 'set-times';
        times.textContent = '×';

        const reps = document.createElement('input');
        reps.type = 'number';
        reps.min = '0';
        reps.step = '1';
        reps.inputMode = 'numeric';
        reps.className = 'set-reps';
        reps.placeholder = 'reps';
        reps.setAttribute('aria-label', 'Reps');

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove-set-btn';
        remove.setAttribute('aria-label', 'Remove set');
        remove.textContent = '×';
        remove.addEventListener('click', () => {
            row.remove();
            renumberSets(block);
            markDirty();
            saveDraftNow();
        });

        if (saved) {
            weight.value = saved.weight ?? '';
            reps.value = saved.reps ?? '';
            if (normalUnit(saved.origUnit) && saved.origValue !== undefined) {
                weight.dataset.origUnit = saved.origUnit;
                weight.dataset.origValue = saved.origValue;
            }
        }

        row.append(label, weight, times, reps, remove);
        setsContainer.appendChild(row);
        renumberSets(block);
        return row;
    }

    async function fetchLastPerformance(name, block) {
        const perf = block.querySelector('.last-performance');
        const trimmed = name.trim();
        if (editId || !trimmed) {
            perf.textContent = '';
            return;
        }
        if (block.dataset.lookedUp === trimmed) return;
        block.dataset.lookedUp = trimmed;
        perf.textContent = 'Loading last performance…';
        perf.classList.remove('last-performance-empty');
        try {
            const askedUnit = formUnit;
            const data = await api.get(`/api/exercises/last?name=${encodeURIComponent(trimmed)}&unit=${askedUnit}`);
            if (block.dataset.lookedUp !== trimmed || askedUnit !== formUnit) return;
            const unit = normalUnit(data.unit) || askedUnit;
            const sets = (data.sets || []).map(s => `${api.formatNumber(s.weight)}×${s.reps}`).join(', ');
            let text = `Last (${api.formatDate(data.date)}): ${sets} ${unit}`;
            if (data.suggestion !== undefined && data.suggestion !== null) {
                text += ` · Try ${api.formatNumber(data.suggestion)} ${unit}`;
                block.dataset.suggestion = String(data.suggestion);
                block.querySelectorAll('.set-weight').forEach(w => { w.placeholder = String(data.suggestion); });
            }
            perf.textContent = text;
        } catch (e) {
            if (block.dataset.lookedUp !== trimmed) return;
            delete block.dataset.suggestion;
            block.querySelectorAll('.set-weight').forEach(w => { w.placeholder = formUnit; });
            perf.textContent = e.status === 404 ? 'First time logging this one.' : 'Could not load last performance.';
            perf.classList.add('last-performance-empty');
        }
    }

    function addExerciseBlock(name = '', savedSets = null) {
        const block = document.createElement('div');
        block.className = 'exercise-block';

        const header = document.createElement('div');
        header.className = 'exercise-header';
        const group = document.createElement('div');
        group.className = 'form-group';
        const label = document.createElement('label');
        label.textContent = 'Exercise';
        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'ex-name';
        nameInput.setAttribute('list', 'exercise-list-data');
        nameInput.placeholder = 'e.g., Lat Pulldown';
        nameInput.autocapitalize = 'words';
        nameInput.value = name;
        group.append(label, nameInput);

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'btn-tertiary delete-ex-btn';
        deleteBtn.textContent = 'Delete';
        deleteBtn.addEventListener('click', () => {
            const hasData = [...block.querySelectorAll('input')].some(i => i.value !== '');
            if (hasData && !confirm('Remove this exercise and its sets?')) return;
            block.remove();
            markDirty();
            saveDraftNow();
        });
        header.append(group, deleteBtn);

        const perf = document.createElement('div');
        perf.className = 'last-performance';
        const setsContainer = document.createElement('div');
        setsContainer.className = 'sets-container';

        const addSetBtn = document.createElement('button');
        addSetBtn.type = 'button';
        addSetBtn.className = 'btn-tertiary add-set-btn';
        addSetBtn.textContent = '+ Add Set';
        addSetBtn.addEventListener('click', () => {
            const row = addSet(block);
            startTimer(lastUsedDuration);
            markDirty();
            saveDraftNow();
            row.querySelector('.set-weight').focus();
        });

        block.append(header, perf, setsContainer, addSetBtn);
        exercisesContainer.appendChild(block);

        nameInput.addEventListener('change', () => fetchLastPerformance(nameInput.value, block));
        nameInput.addEventListener('blur', () => fetchLastPerformance(nameInput.value, block));
        if (name) fetchLastPerformance(name, block);

        if (savedSets && savedSets.length) savedSets.forEach(s => addSet(block, s));
        else addSet(block);
        saveDraftNow();
        return block;
    }

    async function loadUserExercises() {
        if (!datalist) return;
        try {
            const exercises = await api.get('/api/exercises');
            datalist.replaceChildren(...exercises.map(ex => {
                const option = document.createElement('option');
                option.value = ex.name;
                return option;
            }));
        } catch (e) { if (e.status !== 401) console.error('Error loading exercises', e); }
    }

    function renderPresetDropdown(presets) {
        if (!presetSelector) return;
        presetsById = new Map(presets.map(p => [String(p.id), p]));
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = presets.length ? '-- Select a Preset --' : '-- No presets yet (tap the gear) --';
        presetSelector.replaceChildren(placeholder, ...presets.map(p => {
            const option = document.createElement('option');
            option.value = String(p.id);
            option.textContent = p.name;
            return option;
        }));
    }

    if (presetSelector) {
        presetSelector.addEventListener('change', (e) => {
            const preset = presetsById.get(e.target.value);
            if (!preset) return;
            if (draftHasContent(collectDraft()) && !confirm('Replace the exercises you have entered with this preset?')) {
                e.target.value = '';
                return;
            }
            exercisesContainer.replaceChildren();
            preset.exercises.forEach(name => addExerciseBlock(name));
            if (titleInput) titleInput.value = `${preset.name} ${formatDateUS(dateInput && dateInput.value ? dateInput.value : api.today())}`;
            saveDraftNow();
        });
    }

    const presetManager = window.initPresetManager({ onChange: renderPresetDropdown });
    window.initSettingsModal({ onOpen: () => presetManager.load(), onClose: () => presetManager.reset() });

    if (addExerciseBtn) {
        addExerciseBtn.addEventListener('click', () => {
            markDirty();
            const block = addExerciseBlock();
            block.querySelector('.ex-name').focus();
        });
    }

    if (form) {
        form.addEventListener('input', (e) => {
            if (e.target && e.target.classList) e.target.classList.remove('input-invalid');
            if (e.isTrusted && e.target && e.target.classList && e.target.classList.contains('set-weight')) {
                delete e.target.dataset.origUnit;
                delete e.target.dataset.origValue;
            }
            if (e.isTrusted) markDirty();
            saveDraft();
        });
        form.addEventListener('change', (e) => {
            if (e.isTrusted && e.target !== presetSelector) markDirty();
            saveDraft();
        });
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            setFormMessage('');
            document.querySelectorAll('.input-invalid').forEach(el => el.classList.remove('input-invalid'));

            const sets = [];
            const problems = [];
            const badReps = [];
            const badWeight = [];
            document.querySelectorAll('.exercise-block').forEach(block => {
                const nameEl = block.querySelector('.ex-name');
                const name = nameEl.value.trim();
                let setNumber = 1;
                block.querySelectorAll('.set-group').forEach(row => {
                    const w = row.querySelector('.set-weight');
                    const r = row.querySelector('.set-reps');
                    const wBad = w.validity && w.validity.badInput;
                    const rBad = r.validity && r.validity.badInput;
                    if (w.value === '' && r.value === '' && !wBad && !rBad) return;
                    if (w.value === '' || r.value === '' || !name) {
                        if (w.value === '') w.classList.add('input-invalid');
                        if (r.value === '') r.classList.add('input-invalid');
                        if (!name) nameEl.classList.add('input-invalid');
                        problems.push(row);
                        return;
                    }
                    const weight = Number(w.value);
                    const reps = Number(r.value);
                    if (!Number.isFinite(weight) || weight < 0) {
                        w.classList.add('input-invalid');
                        badWeight.push(row);
                        return;
                    }
                    if (!Number.isInteger(reps) || reps < 0) {
                        r.classList.add('input-invalid');
                        badReps.push(row);
                        return;
                    }
                    sets.push({ name, set: setNumber++, weight, reps });
                });
            });

            if (problems.length) {
                setFormMessage('Some sets are missing a weight, reps, or exercise name.');
                problems[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (badWeight.length) {
                setFormMessage('Weight can’t be negative.');
                badWeight[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (badReps.length) {
                setFormMessage('Reps must be a whole number, like 8.');
                badReps[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (sets.length === 0) {
                setFormMessage('Add at least one set before saving.');
                return;
            }

            const payload = {
                title: (titleInput && titleInput.value.trim()) || 'Workout',
                date: (dateInput && dateInput.value) || api.today(),
                unit: formUnit,
                sets
            };

            saveDraftNow();
            if (saveBtn) saveBtn.disabled = true;
            try {
                if (editId) {
                    if (editMissing) throw new api.ApiError('This workout no longer exists.', 404, null);
                    await api.put(`/api/workouts/${editId}`, payload, { keepOnLogout: true });
                    suppressDraft = true;
                    clearDraft();
                    stopTimer();
                    api.flash('Workout updated');
                    window.location.href = '/dashboard';
                    return;
                }
                await api.post('/api/workouts', payload, { keepOnLogout: true });
                clearDraft();
                resetForm();
                stopTimer();
                loadUserExercises();
                api.toast('Workout saved!');
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } catch (err) {
                if (editId && err.status === 404) {
                    showEditMissing();
                    return;
                }
                saveDraftNow();
                if (err.status === 401) {
                    alert('You were logged out. Your workout is kept on this phone - log back in and it will still be here.');
                } else if (err.status === 0) {
                    setFormMessage('No connection. Your workout is kept on this phone - tap Save again when you have signal.');
                } else {
                    setFormMessage(err.message);
                }
            } finally {
                if (saveBtn && !editMissing) saveBtn.disabled = false;
            }
        });
    }

    document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraftNow(); });
    window.addEventListener('pagehide', saveDraftNow);

    function setTimerSpace(on) {
        const body = document.body;
        if (body.classList.contains('timer-active') === on) return;
        const anchor = document.querySelector('main') || body;
        const before = anchor.getBoundingClientRect().top;
        const scrolled = window.scrollY > 0;
        body.classList.toggle('timer-active', on);
        if (scrolled) {
            const delta = anchor.getBoundingClientRect().top - before;
            if (delta) window.scrollBy(0, delta);
        }
    }

    function startTimer(duration) {
        const endAt = Date.now() + duration * 1000;
        localStorage.setItem(TIMER_KEY, String(endAt));
        runTimer(endAt);
    }

    function runTimer(endAt) {
        if (!timerDisplay) return;
        if (countdownInterval) clearInterval(countdownInterval);
        timerDisplay.classList.remove('timer-display-hide', 'timer-display-done');
        timerDisplay.classList.add('timer-display-show');
        setTimerSpace(true);

        const tick = () => {
            const remaining = Math.ceil((endAt - Date.now()) / 1000);
            if (remaining <= 0) {
                clearInterval(countdownInterval);
                localStorage.removeItem(TIMER_KEY);
                timerDisplay.textContent = 'Done!';
                timerDisplay.classList.add('timer-display-done');
                if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
                setTimeout(() => {
                    if (localStorage.getItem(TIMER_KEY)) return;
                    timerDisplay.classList.remove('timer-display-show', 'timer-display-done');
                    timerDisplay.classList.add('timer-display-hide');
                    setTimerSpace(false);
                }, 3000);
                return;
            }
            const minutes = Math.floor(remaining / 60);
            const seconds = remaining % 60;
            timerDisplay.textContent = `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
        };
        tick();
        countdownInterval = setInterval(tick, 250);
    }

    function stopTimer() {
        if (countdownInterval) clearInterval(countdownInterval);
        localStorage.removeItem(TIMER_KEY);
        if (timerDisplay) {
            timerDisplay.classList.remove('timer-display-show', 'timer-display-done');
            timerDisplay.classList.add('timer-display-hide');
        }
        setTimerSpace(false);
    }

    document.querySelectorAll('.timer-btn').forEach(button => {
        button.addEventListener('click', (e) => {
            e.preventDefault();
            lastUsedDuration = parseInt(button.dataset.time);
            localStorage.setItem('repgodRestDuration', String(lastUsedDuration));
            startTimer(lastUsedDuration);
        });
    });
    if (timerDisplay) {
        timerDisplay.addEventListener('click', stopTimer);
        timerDisplay.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                stopTimer();
            }
        });
    }

    const savedTimerEnd = parseInt(localStorage.getItem(TIMER_KEY));
    if (savedTimerEnd && savedTimerEnd > Date.now()) runTimer(savedTimerEnd);
    else localStorage.removeItem(TIMER_KEY);

    function setupEditMode() {
        if (!editId) return;
        document.body.classList.add('editing-workout');
        document.title = 'RepGod - Edit Workout';
        if (logHeading) logHeading.textContent = 'Edit workout';
        if (backLink) backLink.textContent = '← Cancel and go back';
        if (presetGroup) presetGroup.hidden = true;
        if (saveBtn) saveBtn.textContent = 'Save changes';
        if (deleteWorkoutBtn) deleteWorkoutBtn.hidden = false;
    }

    function showEditMissing() {
        editMissing = true;
        suppressDraft = true;
        clearDraft();
        exercisesContainer.replaceChildren();
        const banner = document.getElementById('draft-banner');
        if (banner) banner.remove();
        removeUnitNotice();
        setFormMessage('This workout no longer exists. It may have been deleted.');
        if (saveBtn) saveBtn.disabled = true;
        if (deleteWorkoutBtn) deleteWorkoutBtn.disabled = true;
    }

    async function loadEditWorkout(unit = null) {
        setFormMessage('Loading workout…', 'success');
        editLoaded = false;
        removeUnitNotice();
        let workout;
        try {
            workout = await api.get(`/api/workouts/${editId}${unit ? `?unit=${unit}` : ''}`);
        } catch (e) {
            if (e.status === 401) return false;
            if (e.status === 404) {
                showEditMissing();
                return false;
            }
            const d = readDraft();
            if (e.status === 0 && draftHasContent(d)) {
                formUnit = normalUnit(d.unit) || window.currentUnit();
                editBase = d.base || null;
                editLoaded = true;
                dirty = true;
                fillForm(d);
                showDraftBanner();
                applyFormUnit();
                setFormMessage('No connection. Showing your unsaved changes from this phone.');
                return false;
            }
            setFormMessage(e.message);
            return false;
        }
        setFormMessage('');
        formUnit = normalUnit(workout.unit) || unit || window.currentUnit();
        const base = workoutToDraft(workout);
        editBase = fingerprint(base);
        dirty = false;
        fillForm(base);
        editLoaded = true;
        applyFormUnit();
        return true;
    }

    async function initEditForm() {
        const pending = readDraft();
        const draftUnit = draftHasContent(pending) ? normalUnit(pending.unit) : null;
        const loaded = await loadEditWorkout(draftUnit);
        if (!loaded) return;
        const d = readDraft();
        if (!d) return;
        const sameBase = d.base && d.base === editBase;
        const sameUnit = !normalUnit(d.unit) || d.unit === formUnit;
        if (draftHasContent(d) && sameBase && sameUnit) {
            fillForm(d);
            dirty = true;
            showDraftBanner();
            applyFormUnit();
            return;
        }
        localStorage.removeItem(draftKey);
        if (draftHasContent(d)) {
            setFormMessage('This workout changed since your unsaved edits, so they were discarded. Showing the saved version.', 'success');
        }
    }

    async function initForm(userId) {
        draftKey = keyFor(userId);
        if (editId) await initEditForm();
        else restoreDraft();
    }

    cleanOldEditDrafts();

    if (backLink) {
        backLink.addEventListener('click', () => {
            if (!editId) return;
            suppressDraft = true;
            clearDraft();
        });
    }

    if (deleteWorkoutBtn) {
        deleteWorkoutBtn.addEventListener('click', async () => {
            if (!editId) return;
            if (!confirm('Delete this workout?\nIts sets will be permanently removed.')) return;
            deleteWorkoutBtn.disabled = true;
            try {
                await api.del(`/api/workouts/${editId}`, { keepOnLogout: true });
                suppressDraft = true;
                clearDraft();
                api.flash('Workout deleted');
                window.location.href = '/dashboard';
            } catch (e) {
                if (e.status === 404) {
                    showEditMissing();
                    return;
                }
                deleteWorkoutBtn.disabled = false;
                setFormMessage(e.message);
            }
        });
    }

    document.addEventListener('repgod:unitchange', () => {
        const setting = window.currentUnit();
        if (formUnit !== setting) {
            if (editId) {
                if (editLoaded && !editMissing && !dirty) {
                    loadEditWorkout(setting);
                    return;
                }
            } else if (!typedWeights()) {
                formUnit = setting;
                refreshHints();
            }
        }
        applyFormUnit();
    });

    setupEditMode();

    const cached = window.cachedUser();
    const firstLoad = cached ? initForm(cached.user_id) : Promise.resolve();

    loadUserExercises();
    presetManager.load();
    await firstLoad;

    const user = await window.repgodUser;
    if (!user) return;
    settingConfirmed = true;
    updateUnitNotice();
    const serverKey = keyFor(user.user_id);
    if (serverKey !== draftKey) {
        if (draftKey) {
            resetForm();
            await initForm(user.user_id);
        } else if (!editId && draftHasContent(collectDraft())) {
            draftKey = serverKey;
            saveDraftNow();
        } else {
            await initForm(user.user_id);
        }
    }
});
