from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from ..config import get_settings
from .models import Base


@lru_cache
def _engine():
    s = get_settings()
    s.data_dir.mkdir(parents=True, exist_ok=True)
    kw = {"connect_args": {"check_same_thread": False}} if s.database_url.startswith("sqlite") else {"pool_pre_ping": True}
    e = create_engine(s.database_url, **kw)
    Base.metadata.create_all(e)   # Alembic migrations arrive with Postgres (B7); create_all is fine for the MVP
    return e


@lru_cache
def _factory():
    return sessionmaker(_engine(), expire_on_commit=False)


def get_db() -> Iterator[Session]:
    with _factory()() as s:
        yield s


def reset_for_tests() -> None:
    _engine.cache_clear(); _factory.cache_clear()
