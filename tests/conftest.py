import os

os.environ['DATABASE_URL'] = os.environ.get('TEST_DATABASE_URL') or 'sqlite:///:memory:'
os.environ['SECRET_KEY'] = 'test-secret-key'
os.environ.pop('SIGNUP_CODE', None)
os.environ.pop('FLASK_ENV', None)

import pytest

from app import app as flask_app, db


@pytest.fixture
def app():
    flask_app.config['TESTING'] = True
    flask_app.config['SIGNUP_CODE'] = None
    with flask_app.app_context():
        db.drop_all()
        db.create_all()
        yield flask_app
        db.session.remove()
        db.drop_all()


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def make_client(app):
    return app.test_client


def signup(client, email='user@example.com', password='password123', first_name='Adam', **extra):
    payload = {
        'email': email,
        'password': password,
        'first_name': first_name,
        'last_name': 'Test',
        'height': '70',
    }
    payload.update(extra)
    return client.post('/api/auth/signup', json=payload)


def log_workout(client, sets, date='2026-08-11', title='Push Day'):
    return client.post('/api/workouts', json={'title': title, 'date': date, 'sets': sets})


def exercise_ids(client):
    return {e['name']: e['id'] for e in client.get('/api/exercises').get_json()}
