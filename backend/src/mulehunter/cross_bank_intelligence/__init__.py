"""Cross-Bank Blockchain Intelligence & Multi-Channel Money Mule Detection.

Isolated extension module for MULEHUNTER AI.
Synthetic data only. Scores flag anomalous patterns for human review, never guilt.
"""

from .service import CrossBankService, get_cross_bank_service

__all__ = ["CrossBankService", "get_cross_bank_service"]
