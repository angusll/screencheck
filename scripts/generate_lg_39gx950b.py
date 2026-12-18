#!/usr/bin/env python3
"""Backwards-compatible shortcut to generate LG 39GX950B via the generalized pipeline."""

from generate_monitor_glb import run_pipeline

if __name__ == "__main__":
    raise SystemExit(run_pipeline(["LG 39GX950B"]))
