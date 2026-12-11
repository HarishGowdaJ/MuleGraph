FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 MULEHUNTER_DATA_DIR=/tmp/data MULEHUNTER_DATABASE_URL=sqlite:////tmp/data/mulehunter.db
WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install .
CMD ["sh", "-c", "uvicorn mulehunter.api.app:app --host 0.0.0.0 --port ${PORT:-8080}"]
