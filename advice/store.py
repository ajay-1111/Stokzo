"""Reads one shop's figures. PostgreSQL itself refuses every change, and every other shop."""
from contextlib import contextmanager

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


class Store:
    """A small group of read-only connections."""

    def __init__(self, url: str, limits: dict) -> None:
        """Remember how to connect. Nothing is opened until the first question."""
        self.checked = False
        self.pool = ConnectionPool(url, min_size=0, max_size=limits["poolSize"], open=False, timeout=limits["timeoutMs"] / 1000, kwargs={"row_factory": dict_row, "options": f"-c statement_timeout={int(limits['timeoutMs'])} -c default_transaction_read_only=on"})

    def open(self) -> None:
        """Get ready, and refuse a database role that is too strong."""
        self.pool.open()
        self.check()

    def check(self) -> None:
        """Make sure, once, that this role cannot change anything."""
        if self.checked:
            return
        with self.pool.connection() as db:
            role = db.execute("SELECT rolsuper OR rolbypassrls AS strong, has_table_privilege('sales','INSERT') AS writes FROM pg_roles WHERE rolname=current_user").fetchone()
        if role["strong"] or role["writes"]:
            raise RuntimeError("ADVICE_DATABASE_URL uses a role that can change records. Use the read-only role made by: npm run migrate")
        self.checked = True

    def close(self) -> None:
        """Let go of every connection."""
        self.pool.close()

    def ready(self) -> bool:
        """Can the database be reached?"""
        with self.pool.connection() as db:
            return db.execute("SELECT 1 AS ok").fetchone()["ok"] == 1

    @contextmanager
    def shop(self, org: int, shop: int):
        """A function that reads rows for one business and one shop, and nothing else."""
        self.check()
        with self.pool.connection() as db, db.transaction():
            db.execute("SELECT set_config('app.org',%s,true), set_config('app.shop',%s,true)", (str(org), str(shop)))
            yield lambda text, *values: db.execute(text, values).fetchall()
