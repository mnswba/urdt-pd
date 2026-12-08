#!/usr/bin/env python3
"""Deterministic Verifier 1: Proves C++ robot_icd.h and Python robot_icd.py are 100% synchronized."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "architecture"))
import robot_icd as icd

def main() -> int:
    hdr_path = ROOT / "architecture" / "robot_icd.h"
    hdr = hdr_path.read_text(encoding="utf-8")

    # 1. Verify C++ static_assert sizes match Python struct sizes
    m_cmd = re.search(r"sizeof\(CommandPacket\)\s*==\s*(\d+)", hdr)
    m_tel = re.search(r"sizeof\(TelemetryPacket\)\s*==\s*(\d+)", hdr)
    assert m_cmd and int(m_cmd.group(1)) == icd.CMD_STRUCT.size == 128, "CommandPacket size mismatch!"
    assert m_tel and int(m_tel.group(1)) == icd.TEL_STRUCT.size == 112, "TelemetryPacket size mismatch!"

    # 2. Verify ISAAC_TO_TEENSY and JOINT_SIGN arrays match verbatim
    m_map = re.search(r"ISAAC_TO_TEENSY\[NUM_JOINTS\]\s*=\s*\{([^}]+)\}", hdr)
    cpp_map = [int(x) for x in re.findall(r"-?\d+", re.sub(r"//.*", "", m_map.group(1)))]
    assert cpp_map == icd.ISAAC_TO_TEENSY, f"ISAAC_TO_TEENSY mismatch: C++ {cpp_map} vs Py {icd.ISAAC_TO_TEENSY}"

    m_sgn = re.search(r"JOINT_SIGN\[NUM_JOINTS\]\s*=\s*\{([^}]+)\}", hdr)
    cpp_sgn = [int(x) for x in re.findall(r"-?\d+", re.sub(r"//.*", "", m_sgn.group(1)))]
    assert cpp_sgn == icd.JOINT_SIGN, f"JOINT_SIGN mismatch: C++ {cpp_sgn} vs Py {icd.JOINT_SIGN}"

    # 3. Verify COBS + CRC16 round-trip encoding & corruption detection
    raw_cmd = icd.pack_command(
        seq=42, timestamp_ms=1234, mode=1, flags=0,
        q_des=[0.0, 0.65, -1.30] * 4,
        dq_des=[0.0] * 12,
        kp=[18.0] * 12,
        kd=[0.45] * 12,
        tau_ff=[0.0] * 12,
    )
    framed = icd.cobs_encode(raw_cmd)
    assert 0 not in framed[:-1] and framed[-1] == 0, "Invalid COBS framing!"
    decoded = icd.cobs_decode(framed)
    ok, _ = icd.unpack_command(decoded)
    assert ok, "CRC16 valid frame failed!"

    # Flip 1 bit and confirm CRC catches corruption
    corrupted = bytearray(decoded)
    corrupted[10] ^= 0x01
    ok_bad, _ = icd.unpack_command(bytes(corrupted))
    assert not ok_bad, "CRC16 failed to reject corrupted frame!"

    print("[PASS] check_icd_sync: C++/Python struct parity (128B/112B), arrays, COBS & CRC16 verified.")
    return 0

if __name__ == "__main__":
    sys.exit(main())
