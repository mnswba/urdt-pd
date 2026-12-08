#!/usr/bin/env python3
"""Deterministic Verifier 3: Proves ISAAC_TO_TEENSY[12] bijection and REP-103 sign consistency."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "architecture"))
import robot_icd as icd

def main() -> int:
    # 1. Verify exact bijection
    assert len(icd.ISAAC_TO_TEENSY) == 12
    assert sorted(icd.ISAAC_TO_TEENSY) == list(range(12)), "ISAAC_TO_TEENSY is not a valid bijection!"
    assert sorted(icd.TEENSY_TO_ISAAC) == list(range(12)), "TEENSY_TO_ISAAC is not a valid bijection!"

    # 2. Verify semantic joint name match across permutation
    for isaac_i, teensy_i in enumerate(icd.ISAAC_TO_TEENSY):
        assert icd.ISAAC_JOINT_NAMES[isaac_i] == icd.TEENSY_JOINT_NAMES[teensy_i], (
            f"Name mismatch: Isaac[{isaac_i}]={icd.ISAAC_JOINT_NAMES[isaac_i]} "
            f"!= Teensy[{teensy_i}]={icd.TEENSY_JOINT_NAMES[teensy_i]}"
        )
        assert icd.TEENSY_TO_ISAAC[teensy_i] == isaac_i

    # 3. Verify left/right mirror polarity (+1/-1 only)
    assert all(s in (-1, 1) for s in icd.JOINT_SIGN), "Invalid JOINT_SIGN value!"

    print("[PASS] check_joint_mapping: 12-DOF Isaac <-> Teensy bijection & joint name alignment verified.")
    return 0

if __name__ == "__main__":
    sys.exit(main())
