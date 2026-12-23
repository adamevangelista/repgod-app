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
                sets.push({
                    weight: g.querySelector('.set-weight').value,
                    reps: g.querySelector('.set-reps').value
                });
            });
            exercises.push({ name: block.querySelector('.ex-name').value, sets });
        });
        return {
            title: titleInput ? titleInput.value : '',
            date: dateInput ? dateInput.value : '',
            exercises,
            savedAt: Date.now()
        };
    }

    function draftHasContent(d) {
        if (!d) return false;
        if (d.title && d.title.trim()) return true;
        return (d.exercises || []).some(ex =>
            (ex.name && ex.name.trim()) || (ex.sets || []).some(st => st.weight !== '' || st.reps !== ''));
    }

    function saveDraftNow() {
        if (restoringDraft || !draftKey) return;
        clearTimeout(draftTimer);
        try {
            const d = collectDraft();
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
    }

    function restoreDraft() {
        let d = null;
        try { d = JSON.parse(localStorage.getItem(draftKey)); } catch (e) {}
        if (!draftHasContent(d)) return false;
        restoringDraft = true;
        if (titleInput) titleInput.value = d.title || '';
        if (dateInput && d.date) dateInput.value = d.date;
        (d.exercises || []).forEach(ex => addExerciseBlock(ex.name || '', ex.sets));
        restoringDraft = false;
        showDraftBanner();
        return true;
    }

    function showDraftBanner() {
        if (!form || document.getElementById('draft-banner')) return;
        const banner = document.createElement('div');
        banner.id = 'draft-banner';
        banner.className = 'draft-banner';
        const text = document.createElement('span');
        text.textContent = editId ? 'Restored your unsaved changes.' : 'Restored your unsaved workout.';
        const discard = document.createElement('button');
        discard.type = 'button';
        discard.className = 'btn-tertiary';
        discard.id = 'discard-draft-btn';
        discard.textContent = editId ? 'Undo changes' : 'Start over';
        discard.addEventListener('click', () => {
            if (!confirm(editId ? 'Undo your unsaved changes to this workout?' : 'Discard this unsaved workout?')) return;
            clearDraft();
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
        weight.placeholder = block.dataset.suggestion || window.currentUnit();
        weight.setAttribute('aria-label', `Weight in ${window.currentUnit()}`);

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
            saveDraftNow();
        });

        if (saved) {
            weight.value = saved.weight ?? '';
            reps.value = saved.reps ?? '';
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
            const data = await api.get(`/api/exercises/last?name=${encodeURIComponent(trimmed)}`);
            if (block.dataset.lookedUp !== trimmed) return;
            const unit = window.currentUnit();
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
            block.querySelectorAll('.set-weight').forEach(w => { w.placeholder = window.currentUnit(); });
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
            const block = addExerciseBlock();
            block.querySelector('.ex-name').focus();
        });
    }

    if (form) {
        form.addEventListener('input', (e) => {
            if (e.target && e.target.classList) e.target.classList.remove('input-invalid');
            saveDraft();
        });
        form.addEventListener('change', saveDraft);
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
                sets
            };

            saveDraftNow();
            if (saveBtn) saveBtn.disabled = true;
            try {
                if (editId) {
                    if (editMissing) throw new api.ApiError('This workout no longer exists.', 404, null);
                    await api.put(`/api/workouts/${editId}`, payload, { keepOnLogout: true });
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
                saveDraftNow();
                if (err.status === 401) {
                    alert('You were logged out. Your workout is kept on this phone - log back in and it will still be here.');
                } else if (err.status === 0) {
                    setFormMessage('No connection. Your workout is kept on this phone - tap Save again when you have signal.');
                } else {
                    setFormMessage(err.message);
                }
            } finally {
                if (saveBtn) saveBtn.disabled = false;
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

    async function loadEditWorkout() {
        setFormMessage('Loading workout…', 'success');
        let workout;
        try {
            workout = await api.get(`/api/workouts/${editId}`);
        } catch (e) {
            if (e.status === 401) return;
            if (e.status === 404) {
                editMissing = true;
                setFormMessage('This workout no longer exists. It may have been deleted.');
                if (saveBtn) saveBtn.disabled = true;
                if (deleteWorkoutBtn) deleteWorkoutBtn.disabled = true;
            } else {
                setFormMessage(e.message);
            }
            return;
        }
        setFormMessage('');
        restoringDraft = true;
        exercisesContainer.replaceChildren();
        if (titleInput) titleInput.value = workout.title || '';
        if (dateInput) dateInput.value = workout.date || api.today();
        (workout.exercises || []).forEach(ex => {
            addExerciseBlock(ex.name, (ex.sets || []).map(st => ({ weight: st.weight, reps: st.reps })));
        });
        restoringDraft = false;
    }

    async function initForm(userId) {
        draftKey = keyFor(userId);
        if (editId) {
            if (!restoreDraft()) await loadEditWorkout();
        } else {
            restoreDraft();
        }
    }

    if (deleteWorkoutBtn) {
        deleteWorkoutBtn.addEventListener('click', async () => {
            if (!editId) return;
            if (!confirm('Delete this workout?\nIts sets will be permanently removed.')) return;
            deleteWorkoutBtn.disabled = true;
            try {
                await api.del(`/api/workouts/${editId}`, { keepOnLogout: true });
                clearDraft();
                api.flash('Workout deleted');
                window.location.href = '/dashboard';
            } catch (e) {
                deleteWorkoutBtn.disabled = false;
                setFormMessage(e.message);
            }
        });
    }

    document.addEventListener('repgod:unitchange', () => {
        document.querySelectorAll('.exercise-block').forEach(block => {
            delete block.dataset.lookedUp;
            delete block.dataset.suggestion;
            block.querySelectorAll('.set-weight').forEach(w => {
                w.placeholder = window.currentUnit();
                w.setAttribute('aria-label', `Weight in ${window.currentUnit()}`);
            });
            const name = block.querySelector('.ex-name').value;
            if (name.trim()) fetchLastPerformance(name, block);
        });
    });

    setupEditMode();

    const cached = window.cachedUser();
    const firstLoad = cached ? initForm(cached.user_id) : Promise.resolve();

    loadUserExercises();
    presetManager.load();
    await firstLoad;

    const user = await window.repgodUser;
    if (!user) return;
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
