FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    FLASK_APP=app.py \
    PORT=8080

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

RUN useradd --create-home --uid 10001 appuser
COPY --chown=appuser:appuser . .
USER appuser

EXPOSE 8080

CMD ["sh", "-c", "flask db upgrade && exec gunicorn app:app --bind 0.0.0.0:${PORT} --workers 1 --threads 8 --timeout 60 --graceful-timeout 8 --access-logfile - --error-logfile -"]
