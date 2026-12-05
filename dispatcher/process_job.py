"""Shared kill-on-close Windows job containment for model and recovery processes."""
from __future__ import annotations

import os
import subprocess

IS_WINDOWS = os.name == "nt"


class Unknown(Exception):
    """An operating-system inspection failed or hung: the answer is unknown, so nothing is confirmed."""


# ---------------------------------------------------------------- Windows Job Objects
# A run's model process is started suspended, placed in a job that kills every member when its last
# handle closes, then resumed. Everything it starts joins the job, however briefly an intermediate
# lives. If the wrapper dies, Windows closes its handle and the whole job dies with it.

if IS_WINDOWS:
    import ctypes
    from ctypes import wintypes

    class _BasicLimit(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                    ("SchedulingClass", wintypes.DWORD)]

    class _IoCounters(ctypes.Structure):
        _fields_ = [(n, ctypes.c_uint64) for n in ("ReadOps", "WriteOps", "OtherOps", "ReadBytes", "WriteBytes",
                                                    "OtherBytes")]

    class _ExtendedLimit(ctypes.Structure):
        _fields_ = [("Basic", _BasicLimit), ("Io", _IoCounters), ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t)]

    class _Accounting(ctypes.Structure):
        _fields_ = [("TotalUserTime", ctypes.c_int64), ("TotalKernelTime", ctypes.c_int64),
                    ("ThisPeriodTotalUserTime", ctypes.c_int64), ("ThisPeriodTotalKernelTime", ctypes.c_int64),
                    ("TotalPageFaultCount", wintypes.DWORD), ("TotalProcesses", wintypes.DWORD),
                    ("ActiveProcesses", wintypes.DWORD), ("TotalTerminatedProcesses", wintypes.DWORD)]

    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _ntdll = ctypes.WinDLL("ntdll")
    _k32.CreateJobObjectW.restype = wintypes.HANDLE
    _k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    _k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _k32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
    _k32.CloseHandle.argtypes = [wintypes.HANDLE]
    _k32.CloseHandle.restype = wintypes.BOOL
    _k32.QueryInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD,
                                               ctypes.c_void_p]
    _ntdll.NtResumeProcess.argtypes = [wintypes.HANDLE]


class Job:
    """A kill-on-close Windows job for one run; a no-op elsewhere (POSIX uses the process group)."""

    def __init__(self):
        self.handle = None
        self.assigned = False
        if not IS_WINDOWS:
            return
        h = _k32.CreateJobObjectW(None, None)
        if not h:
            raise OSError(ctypes.get_last_error(), "CreateJobObject failed")
        info = _ExtendedLimit()
        info.Basic.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not _k32.SetInformationJobObject(h, 9, ctypes.byref(info), ctypes.sizeof(info)):
            err = ctypes.get_last_error()
            _k32.CloseHandle(h)
            raise OSError(err, "SetInformationJobObject failed")
        self.handle = h

    def adopt_and_resume(self, proc: subprocess.Popen) -> None:
        if not IS_WINDOWS:
            return
        if not _k32.AssignProcessToJobObject(self.handle, int(proc._handle)):
            raise OSError(ctypes.get_last_error(), "AssignProcessToJobObject failed")
        self.assigned = True
        if _ntdll.NtResumeProcess(int(proc._handle)) != 0:
            raise OSError(0, "NtResumeProcess failed")

    def close(self) -> None:
        """Close our non-inheritable handle even if the terminal tab stays open."""
        if IS_WINDOWS and self.handle:
            if not _k32.CloseHandle(self.handle):
                raise OSError(ctypes.get_last_error(), "CloseHandle failed")
            self.handle = None

    def terminate(self) -> None:
        if IS_WINDOWS and self.handle:
            _k32.TerminateJobObject(self.handle, 1)

    def active(self) -> int:
        """Live processes in the job; raises Unknown if Windows can't say."""
        if not IS_WINDOWS:
            return 0
        acc = _Accounting()
        if not _k32.QueryInformationJobObject(self.handle, 1, ctypes.byref(acc), ctypes.sizeof(acc), None):
            raise Unknown("QueryInformationJobObject failed")
        return int(acc.ActiveProcesses)


