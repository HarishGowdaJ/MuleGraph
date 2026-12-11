"""Top-level alias package so `python -m cross_bank_intelligence.demo_runner` works directly."""
from mulehunter.cross_bank_intelligence import CrossBankService, get_cross_bank_service

__all__ = ["CrossBankService", "get_cross_bank_service"]
