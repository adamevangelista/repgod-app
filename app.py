import hmac
import json
import logging
import math
import os
import sqlite3
from datetime import date, timedelta
from functools import wraps

from flask import Flask, g, jsonify, request, send_from_directory, session
from flask_migrate import Migrate
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import event, func, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import validates
from sqlalchemy.pool import NullPool
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

log = logging.getLogger(__name__)

IS_PRODUCTION = os.environ.get('FLASK_ENV') == 'production'


def _database_url():
    url = os.environ.get('DATABASE_URL') or 'sqlite:///liftlogic.db'
    parsed = make_url(url)
    if parsed.drivername in ('postgres', 'postgresql'):
        parsed = parsed.set(drivername='postgresql+psycopg')
    return parsed.render_as_string(hide_password=False)


def _engine_options(url, production):
    if url.startswith('sqlite'):
        return {}
    if production:
        return {'poolclass': NullPool}
    return {'pool_pre_ping': True, 'pool_recycle': 300}


def _secret_key():
    key = os.environ.get('SECRET_KEY')
    if key:
        return key
    if IS_PRODUCTION:
        raise RuntimeError(
            "SECRET_KEY must be set when FLASK_ENV=production. "
            "Generate one with: python -c \"import secrets; print(secrets.token_hex(32))\""
        )
    return 'dev-only-insecure-key-change-me'


app = Flask(__name__, static_folder='public')
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

app.config['SQLALCHEMY_DATABASE_URI'] = _database_url()
app.config['SQLALCHEMY_ENGINE_OPTIONS'] = _engine_options(app.config['SQLALCHEMY_DATABASE_URI'], IS_PRODUCTION)
if IS_PRODUCTION and app.config['SQLALCHEMY_DATABASE_URI'].startswith('sqlite'):
    log.warning(
        "DATABASE_URL is not set to a hosted database. Data is stored in a "
        "SQLite file inside the container and WILL BE LOST on the next deploy "
        "or restart. Point DATABASE_URL at a Postgres database."
    )
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
app.config['SECRET_KEY'] = _secret_key()
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SECURE'] = IS_PRODUCTION
app.config['PERMANENT_SESSION_LIFETIME'] = timedelta(days=180)
app.config['SESSION_REFRESH_EACH_REQUEST'] = True
app.config['MAX_CONTENT_LENGTH'] = 1024 * 1024
app.config['SIGNUP_CODE'] = os.environ.get('SIGNUP_CODE') or None

db = SQLAlchemy(app)
migrate = Migrate(app, db)


@event.listens_for(Engine, "connect")
def _enable_sqlite_foreign_keys(dbapi_connection, connection_record):
    # SQLite ignores foreign key constraints unless explicitly enabled per
    # connection. Postgres (production) always enforces them, so leaving
    # this off in dev/test would hide FK bugs until they hit production.
    if isinstance(dbapi_connection, sqlite3.Connection):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


class Users(db.Model):
    user_id = db.Column(db.Integer, primary_key=True)
    email = db.Column(db.String(254), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)
    first_name = db.Column(db.String(50), nullable=False)
    last_name = db.Column(db.String(50), nullable=False)
    height = db.Column(db.String(20), nullable=True)
    session_version = db.Column(db.Integer, nullable=False, default=0, server_default=text('0'))
    created_at = db.Column(db.DateTime, nullable=False, server_default=func.now())


class BodyWeight(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey('users.user_id', ondelete='CASCADE'), nullable=False, index=True)
    weight = db.Column(db.Float, nullable=False)
    date = db.Column(db.Date, nullable=False)


class Presets(db.Model):
    preset_id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey('users.user_id', ondelete='CASCADE'), nullable=False, index=True)
    preset_name = db.Column(db.String(100), nullable=False)
    exercises_json = db.Column(db.Text, nullable=False)


class Workouts(db.Model):
    workout_id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey('users.user_id', ondelete='CASCADE'), nullable=False, index=True)
    workout_date = db.Column(db.Date, nullable=False, index=True)
    title = db.Column(db.String(100), nullable=False)


def exercise_key(name):
    return name.strip().lower()


class Exercises(db.Model):
    exercise_id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey('users.user_id', ondelete='CASCADE'), nullable=False, index=True)
    exercise_name = db.Column(db.String(100), nullable=False)
    name_key = db.Column(db.String(100), nullable=False)
    __table_args__ = (db.UniqueConstraint('user_id', 'name_key'),)

    @validates('exercise_name')
    def _sync_name_key(self, key, value):
        self.name_key = exercise_key(value)
        return value


class Sets(db.Model):
    set_id = db.Column(db.Integer, primary_key=True)
    workout_id = db.Column(db.Integer, db.ForeignKey('workouts.workout_id', ondelete='CASCADE'), nullable=False, index=True)
    exercise_id = db.Column(db.Integer, db.ForeignKey('exercises.exercise_id', ondelete='CASCADE'), nullable=False, index=True)
    set_number = db.Column(db.Integer, nullable=False)
    weight = db.Column(db.Float, nullable=False)
    reps = db.Column(db.Integer, nullable=False)


class ApiError(Exception):
    def __init__(self, status, message, **extra):
        super().__init__(message)
        self.status = status
        self.message = message
        self.extra = extra


@app.errorhandler(ApiError)
def _handle_api_error(err):
    db.session.rollback()
    return jsonify({"error": err.message, **err.extra}), err.status


@app.errorhandler(HTTPException)
def _handle_http_error(err):
    if request.path.startswith('/api/'):
        messages = {
            404: "Not found",
            405: "Method not allowed",
            413: "Request is too large",
        }
        return jsonify({"error": messages.get(err.code, err.name)}), err.code
    return err


@app.errorhandler(Exception)
def _handle_unexpected_error(err):
    db.session.rollback()
    log.exception("Unhandled error on %s %s", request.method, request.path)
    if request.path.startswith('/api/'):
        return jsonify({"error": "Something went wrong. Please try again."}), 500
    return "Something went wrong.", 500


@app.after_request
def _set_headers(response):
    if request.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    else:
        response.headers['Cache-Control'] = 'no-cache'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'same-origin'
    return response


def json_body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ApiError(400, "Request body must be a JSON object")
    return data


def clean_str(data, field, label, max_len, required=True):
    value = data.get(field)
    if value is None:
        value = ''
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        raise ApiError(400, f"{label} must be text")
    value = str(value).strip()
    if required and not value:
        raise ApiError(400, f"{label} is required")
    if len(value) > max_len:
        raise ApiError(400, f"{label} must be at most {max_len} characters")
    return value


def parse_float(value, label, minimum=0.0, maximum=100000.0, allow_zero=True):
    if isinstance(value, bool):
        raise ApiError(400, f"{label} must be a number")
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ApiError(400, f"{label} must be a number")
    if not math.isfinite(number) or number < minimum or number > maximum or (not allow_zero and number == 0):
        raise ApiError(400, f"{label} is out of range")
    return number


def parse_int(value, label, minimum=0, maximum=100000):
    if isinstance(value, bool):
        raise ApiError(400, f"{label} must be a whole number")
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ApiError(400, f"{label} must be a whole number")
    if not math.isfinite(number) or number != int(number):
        raise ApiError(400, f"{label} must be a whole number")
    number = int(number)
    if number < minimum or number > maximum:
        raise ApiError(400, f"{label} is out of range")
    return number


def parse_date(value, label="Date"):
    if not isinstance(value, str):
        raise ApiError(400, f"{label} must be a date in YYYY-MM-DD format")
    try:
        return date.fromisoformat(value.strip()[:10])
    except ValueError:
        raise ApiError(400, f"{label} must be a date in YYYY-MM-DD format")


def user_json(user):
    return {
        "user_id": user.user_id,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "email": user.email,
    }


def preset_json(preset):
    return {"id": preset.preset_id, "name": preset.preset_name, "exercises": json.loads(preset.exercises_json)}


def start_session(user):
    session.clear()
    session.permanent = True
    session['user_id'] = user.user_id
    session['session_version'] = user.session_version


def current_user():
    user_id = session.get('user_id')
    if user_id is None:
        return None
    user = db.session.get(Users, user_id)
    if not user or session.get('session_version') != user.session_version:
        return None
    return user


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        user = current_user()
        if not user:
            session.clear()
            return jsonify({"error": "Authentication required"}), 401
        g.user = user
        g.user_id = user.user_id
        return view(*args, **kwargs)
    return wrapped


def owned_exercise(exercise_id):
    exercise = Exercises.query.filter_by(exercise_id=exercise_id, user_id=g.user_id).first()
    if not exercise:
        raise ApiError(404, "Exercise not found")
    return exercise


def owned_preset(preset_id):
    preset = Presets.query.filter_by(preset_id=preset_id, user_id=g.user_id).first()
    if not preset:
        raise ApiError(404, "Preset not found")
    return preset


def find_exercise_by_name(name):
    return Exercises.query.filter_by(user_id=g.user_id, name_key=exercise_key(name)).first()


def get_or_create_exercise(name):
    exercise = find_exercise_by_name(name)
    if exercise:
        return exercise
    try:
        with db.session.begin_nested():
            exercise = Exercises(user_id=g.user_id, exercise_name=name)
            db.session.add(exercise)
    except IntegrityError:
        exercise = find_exercise_by_name(name)
        if not exercise:
            raise
    return exercise


def renumber_sets(workout_id, exercise_id, moved_ids=frozenset()):
    sets = Sets.query.filter_by(workout_id=workout_id, exercise_id=exercise_id).all()
    sets.sort(key=lambda s: (s.set_id in moved_ids, s.set_number, s.set_id))
    for number, s in enumerate(sets, start=1):
        s.set_number = number


def delete_empty_workouts():
    empty_ids = [w.workout_id for w in
                 Workouts.query.outerjoin(Sets).filter(Workouts.user_id == g.user_id, Sets.set_id.is_(None)).all()]
    if empty_ids:
        Workouts.query.filter(Workouts.workout_id.in_(empty_ids)).delete(synchronize_session=False)


@app.route('/')
def serve_home(): return send_from_directory(app.static_folder, 'dashboard.html')
@app.route('/log')
def serve_log_page(): return send_from_directory(app.static_folder, 'index.html')
@app.route('/history')
def serve_history(): return send_from_directory(app.static_folder, 'history.html')
@app.route('/login')
def serve_login(): return send_from_directory(app.static_folder, 'login.html')
@app.route('/signup')
def serve_signup(): return send_from_directory(app.static_folder, 'signup.html')
@app.route('/dashboard')
def serve_dashboard(): return send_from_directory(app.static_folder, 'dashboard.html')


@app.route('/<path:path>')
def serve_static_files(path):
    if path.startswith('api/') or path == 'api':
        raise ApiError(404, "Not found")
    return send_from_directory(app.static_folder, path)


@app.route('/api/live')
def live():
    return jsonify({"ok": True}), 200


@app.route('/api/health')
def health():
    backend = db.engine.url.get_backend_name()
    try:
        db.session.execute(text('SELECT 1'))
    except Exception:
        db.session.rollback()
        log.exception("Health check could not reach the database")
        return jsonify({"ok": False, "database": backend}), 503
    return jsonify({"ok": True, "database": backend}), 200


@app.route('/api/config')
def public_config():
    return jsonify({"signup_code_required": bool(app.config.get('SIGNUP_CODE'))}), 200


@app.route('/api/auth/signup', methods=['POST'])
def signup():
    data = json_body()

    expected_code = app.config.get('SIGNUP_CODE')
    if expected_code:
        given = data.get('signup_code')
        given = given.strip() if isinstance(given, str) else ''
        if not hmac.compare_digest(given.encode(), expected_code.encode()):
            raise ApiError(403, "Invalid signup code")

    email = clean_str(data, 'email', 'Email', 254).lower()
    local, _, domain = email.partition('@')
    if not local or '.' not in domain or ' ' in email:
        raise ApiError(400, "Enter a valid email address")
    password = data.get('password')
    if not isinstance(password, str) or len(password) < 8:
        raise ApiError(400, "Password must be at least 8 characters")
    if len(password) > 256:
        raise ApiError(400, "Password must be at most 256 characters")
    first_name = clean_str(data, 'first_name', 'First name', 50)
    last_name = clean_str(data, 'last_name', 'Last name', 50)
    height = clean_str(data, 'height', 'Height', 20, required=False) or None
    weight = data.get('weight')
    weight = parse_float(weight, 'Weight', minimum=0, maximum=2000, allow_zero=False) if weight not in (None, '') else None
    raw_date = data.get('date')
    weight_date = parse_date(raw_date) if raw_date not in (None, '') else date.today()

    if Users.query.filter_by(email=email).first():
        raise ApiError(409, "An account with this email already exists")

    user = Users(email=email, password_hash=generate_password_hash(password),
                 first_name=first_name, last_name=last_name, height=height)
    db.session.add(user)
    try:
        db.session.flush()
        if weight is not None:
            db.session.add(BodyWeight(user_id=user.user_id, weight=weight, date=weight_date))
        db.session.commit()
    except IntegrityError:
        raise ApiError(409, "An account with this email already exists")

    start_session(user)
    return jsonify(user_json(user)), 201


@app.route('/api/auth/login', methods=['POST'])
def login():
    data = json_body()
    email = data.get('email')
    password = data.get('password')
    if not isinstance(email, str) or not isinstance(password, str) or not email.strip() or not password:
        raise ApiError(400, "Email and password are required")
    user = Users.query.filter_by(email=email.strip().lower()).first()
    if not user or not check_password_hash(user.password_hash, password):
        raise ApiError(401, "Invalid email or password")
    start_session(user)
    return jsonify(user_json(user)), 200


@app.route('/api/auth/logout', methods=['POST'])
def logout():
    user = current_user()
    if user:
        user.session_version += 1
        db.session.commit()
    session.clear()
    return jsonify({"message": "Logged out"}), 200


@app.route('/api/me', methods=['GET'])
@login_required
def get_me():
    return jsonify(user_json(g.user)), 200


def parse_preset(data):
    name = clean_str(data, 'name', 'Preset name', 100)
    exercises = data.get('exercises')
    if not isinstance(exercises, list):
        raise ApiError(400, "Exercises must be a list of names")
    cleaned = []
    for item in exercises:
        if not isinstance(item, str):
            raise ApiError(400, "Exercises must be a list of names")
        item = item.strip()
        if not item:
            continue
        if len(item) > 100:
            raise ApiError(400, "Exercise names must be at most 100 characters")
        cleaned.append(item)
    if not cleaned:
        raise ApiError(400, "Add at least one exercise to the preset")
    if len(cleaned) > 50:
        raise ApiError(400, "A preset can have at most 50 exercises")
    return name, cleaned


@app.route('/api/presets', methods=['GET'])
@login_required
def get_presets():
    presets = Presets.query.filter_by(user_id=g.user_id).order_by(Presets.preset_name.asc(), Presets.preset_id.asc()).all()
    return jsonify([preset_json(p) for p in presets]), 200


@app.route('/api/presets', methods=['POST'])
@login_required
def create_preset():
    name, exercises = parse_preset(json_body())
    preset = Presets(user_id=g.user_id, preset_name=name, exercises_json=json.dumps(exercises))
    db.session.add(preset)
    db.session.commit()
    return jsonify(preset_json(preset)), 201


@app.route('/api/presets/<int:preset_id>', methods=['PUT'])
@login_required
def update_preset(preset_id):
    preset = owned_preset(preset_id)
    name, exercises = parse_preset(json_body())
    preset.preset_name = name
    preset.exercises_json = json.dumps(exercises)
    db.session.commit()
    return jsonify(preset_json(preset)), 200


@app.route('/api/presets/<int:preset_id>', methods=['DELETE'])
@login_required
def delete_preset(preset_id):
    preset = owned_preset(preset_id)
    db.session.delete(preset)
    db.session.commit()
    return jsonify({"message": "Deleted"}), 200


@app.route('/api/weight', methods=['GET'])
@login_required
def get_weight_history():
    weights = (BodyWeight.query.filter_by(user_id=g.user_id)
               .order_by(BodyWeight.date.desc(), BodyWeight.id.desc()).limit(10).all())
    return jsonify([{"date": w.date.isoformat(), "weight": w.weight} for w in weights]), 200


@app.route('/api/weight', methods=['POST'])
@login_required
def log_weight():
    data = json_body()
    weight = parse_float(data.get('weight'), 'Weight', minimum=0, maximum=2000, allow_zero=False)
    raw_date = data.get('date')
    entry_date = parse_date(raw_date) if raw_date not in (None, '') else date.today()
    entry = BodyWeight(user_id=g.user_id, weight=weight, date=entry_date)
    db.session.add(entry)
    db.session.commit()
    return jsonify({"date": entry.date.isoformat(), "weight": entry.weight}), 201


@app.route('/api/workouts', methods=['POST'])
@login_required
def log_workout():
    data = json_body()
    title = clean_str(data, 'title', 'Workout title', 100, required=False) or "Workout"
    workout_date = parse_date(data.get('date'), "Workout date")
    raw_sets = data.get('sets')
    if not isinstance(raw_sets, list):
        raise ApiError(400, "Sets must be a list")

    parsed = []
    for index, s in enumerate(raw_sets, start=1):
        if not isinstance(s, dict):
            raise ApiError(400, f"Set {index} is not valid")
        name = s.get('name')
        name = name.strip() if isinstance(name, str) else ''
        if not name:
            continue
        if len(name) > 100:
            raise ApiError(400, "Exercise names must be at most 100 characters")
        if s.get('weight') in (None, '') or s.get('reps') in (None, ''):
            raise ApiError(400, f"Every set of {name} needs a weight and reps")
        weight = parse_float(s.get('weight'), f"Weight for {name}")
        reps = parse_int(s.get('reps'), f"Reps for {name}", maximum=10000)
        parsed.append((name, weight, reps))

    if not parsed:
        raise ApiError(400, "Add at least one set with an exercise name before saving")

    workout = Workouts(user_id=g.user_id, title=title, workout_date=workout_date)
    db.session.add(workout)
    db.session.flush()

    exercises = {}
    counters = {}
    for name, weight, reps in parsed:
        key = exercise_key(name)
        if key not in exercises:
            exercises[key] = get_or_create_exercise(name)
        counters[key] = counters.get(key, 0) + 1
        db.session.add(Sets(workout_id=workout.workout_id, exercise_id=exercises[key].exercise_id,
                            set_number=counters[key], weight=weight, reps=reps))
    db.session.commit()
    return jsonify({"workout_id": workout.workout_id}), 201


@app.route('/api/workouts/dates', methods=['GET'])
@login_required
def get_workout_dates():
    rows = (db.session.query(Workouts.workout_date).join(Sets)
            .filter(Workouts.user_id == g.user_id).distinct().order_by(Workouts.workout_date.asc()).all())
    return jsonify([r.workout_date.isoformat() for r in rows]), 200


@app.route('/api/exercises', methods=['GET'])
@login_required
def get_all_exercises():
    exercises = (Exercises.query.filter_by(user_id=g.user_id)
                 .order_by(func.lower(Exercises.exercise_name).asc(), Exercises.exercise_id.asc()).all())
    return jsonify([{"id": ex.exercise_id, "name": ex.exercise_name} for ex in exercises]), 200


@app.route('/api/exercises/last', methods=['GET'])
@login_required
def get_last_performance():
    name = (request.args.get('name') or '').strip()
    if not name:
        raise ApiError(400, "Exercise name is required")
    exercise = find_exercise_by_name(name)
    if not exercise:
        raise ApiError(404, "No data")
    last_workout = (Workouts.query.join(Sets)
                    .filter(Workouts.user_id == g.user_id, Sets.exercise_id == exercise.exercise_id)
                    .order_by(Workouts.workout_date.desc(), Workouts.workout_id.desc()).first())
    if not last_workout:
        raise ApiError(404, "No data")
    sets = (Sets.query.filter_by(workout_id=last_workout.workout_id, exercise_id=exercise.exercise_id)
            .order_by(Sets.set_number.asc()).all())
    best_set = max(sets, key=lambda s: (s.weight, s.reps))
    suggestion = best_set.weight + (5 if best_set.reps >= 8 else 2.5 if best_set.reps >= 5 else 0)
    return jsonify({
        "date": last_workout.workout_date.isoformat(),
        "sets": [{"weight": s.weight, "reps": s.reps} for s in sets],
        "suggestion": suggestion,
    }), 200


@app.route('/api/exercises/<int:exercise_id>/history', methods=['GET'])
@login_required
def get_history(exercise_id):
    exercise = owned_exercise(exercise_id)
    rows = (db.session.query(Workouts.workout_date, Sets.set_number, Sets.weight, Sets.reps)
            .join(Sets, Sets.workout_id == Workouts.workout_id)
            .filter(Workouts.user_id == g.user_id, Sets.exercise_id == exercise.exercise_id)
            .order_by(Workouts.workout_date.asc(), Workouts.workout_id.asc(), Sets.set_number.asc()).all())
    return jsonify([{"workout_date": r.workout_date.isoformat(), "set_number": r.set_number,
                     "weight": r.weight, "reps": r.reps} for r in rows]), 200


@app.route('/api/exercises/<int:exercise_id>/sets', methods=['POST'])
@login_required
def add_set_manually(exercise_id):
    exercise = owned_exercise(exercise_id)
    data = json_body()
    set_date = parse_date(data.get('date'))
    weight = parse_float(data.get('weight'), 'Weight')
    reps = parse_int(data.get('reps'), 'Reps', maximum=10000)

    workout = (Workouts.query.filter_by(user_id=g.user_id, workout_date=set_date)
               .order_by(Workouts.workout_id.asc()).first())
    if not workout:
        workout = Workouts(user_id=g.user_id, workout_date=set_date, title="Manual Log")
        db.session.add(workout)
        db.session.flush()

    last_number = (db.session.query(func.max(Sets.set_number))
                   .filter_by(workout_id=workout.workout_id, exercise_id=exercise.exercise_id).scalar()) or 0
    db.session.add(Sets(workout_id=workout.workout_id, exercise_id=exercise.exercise_id,
                        set_number=last_number + 1, weight=weight, reps=reps))
    db.session.commit()
    return jsonify({"message": "Set added"}), 201


@app.route('/api/exercises/<int:exercise_id>', methods=['PUT'])
@login_required
def rename_exercise(exercise_id):
    exercise = owned_exercise(exercise_id)
    data = json_body()
    new_name = clean_str(data, 'name', 'Exercise name', 100)
    force_merge = data.get('force_merge') is True

    target = find_exercise_by_name(new_name)
    if target and target.exercise_id != exercise.exercise_id:
        if not force_merge:
            raise ApiError(409, "Merge needed", target_id=target.exercise_id)
        moved = Sets.query.filter_by(exercise_id=exercise.exercise_id).all()
        workout_ids = {s.workout_id for s in moved}
        moved_ids = frozenset(s.set_id for s in moved)
        for s in moved:
            s.exercise_id = target.exercise_id
        db.session.flush()
        for workout_id in workout_ids:
            renumber_sets(workout_id, target.exercise_id, moved_ids)
        db.session.delete(exercise)
        db.session.commit()
        return jsonify({"message": f"Merged into {target.exercise_name}"}), 200

    exercise.exercise_name = new_name
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        target = find_exercise_by_name(new_name)
        if target and target.exercise_id != exercise_id:
            raise ApiError(409, "Merge needed", target_id=target.exercise_id)
        raise
    return jsonify({"message": "Exercise renamed"}), 200


@app.route('/api/exercises/<int:exercise_id>', methods=['DELETE'])
@login_required
def delete_exercise(exercise_id):
    exercise = owned_exercise(exercise_id)
    Sets.query.filter_by(exercise_id=exercise.exercise_id).delete(synchronize_session=False)
    db.session.delete(exercise)
    db.session.flush()
    delete_empty_workouts()
    db.session.commit()
    return jsonify({"message": "Deleted"}), 200


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5000))
    app.run(host='0.0.0.0', port=port)
