"""Cooperative deadline/cancel checks and work limits for pure-Python loops on Krita's UI thread."""
import time

try:
    from . import ops as core
except Exception:
    import ops as core

CHECK_EVERY_DABS = 256


def checker(args):
    """Callable that raises once the request is cancelled or past its deadline."""
    is_set = getattr(core._arg(args, "_oc_cancel_event"), "is_set", None)
    try: deadline = float(core._arg(args, "_oc_deadline_monotonic"))
    except (TypeError, ValueError): deadline = None

    def check():
        if callable(is_set) and is_set(): raise core.OpError("Operation was cancelled; nothing was written.", "BRIDGE_CANCELLED")
        if deadline is not None and time.monotonic() >= deadline: raise core.OpError("Operation timed out at its deadline; nothing was written.", "BRIDGE_TIMEOUT")

    return check


def unchecked(): pass


def require(work, limit, label):
    if work > limit: raise core.OpError("%s needs %d pixel operations (limit %d); reduce the size or area, or split it." % (label, work, limit), "INVALID_ARGUMENT")
