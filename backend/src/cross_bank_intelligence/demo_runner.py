"""Entry-point shim for `python -m cross_bank_intelligence.demo_runner`."""
from mulehunter.cross_bank_intelligence.demo_runner import main, run_terminal_demo

__all__ = ["main", "run_terminal_demo"]

if __name__ == "__main__":
    main()
