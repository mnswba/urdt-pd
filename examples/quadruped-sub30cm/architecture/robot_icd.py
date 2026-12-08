"""
SINGLE SOURCE OF TRUTH — SUB-30CM 12-DOF QDD QUADRUPED BINARY ICD (v1.0)
Owned by: Dept 2 (System Architecture & Integration Lead)
Synchronized with: architecture/robot_icd.h
Verified by: python verifiers/check_icd_sync.py
"""
import struct
from dataclasses import dataclass
from typing import List, Tuple

NUM_JOINTS = 12
NUM_CAN_BUSES = 3
MOTORS_PER_BUS = 4
CAN_BAUD_BPS = 1_000_000
WATCHDOG_MS = 40

SCALE_POS_RAD = 4000.0
SCALE_VEL_RAD_S = 500.0
SCALE_TAU_NM = 1000.0
SCALE_KP = 100.0
SCALE_KD = 1000.0
SCALE_QUAT = 10000.0
SCALE_GYRO_RAD_S = 1000.0

MAX_TORQUE_NM = 3.50
SAFE_DAMP_KD = 0.35
TEMP_WARN_C = 65
TEMP_DERATE_C = 75
TEMP_CUTOFF_C = 85
VBUS_MIN_MV = 20400
VBUS_MAX_MV = 28500

# Teensy physical order: FR(0..2), FL(3..5), RR(6..8), RL(9..11) -> [HAA, HFE, KFE]
TEENSY_JOINT_NAMES = [
    "FR_HAA", "FR_HFE", "FR_KFE",
    "FL_HAA", "FL_HFE", "FL_KFE",
    "RR_HAA", "RR_HFE", "RR_KFE",
    "RL_HAA", "RL_HFE", "RL_KFE",
]

# Isaac Lab joint order (type-grouped: HAA[4], HFE[4], KFE[4] in FL, FR, RL, RR)
ISAAC_JOINT_NAMES = [
    "FL_HAA", "FR_HAA", "RL_HAA", "RR_HAA",
    "FL_HFE", "FR_HFE", "RL_HFE", "RR_HFE",
    "FL_KFE", "FR_KFE", "RL_KFE", "RR_KFE",
]

# ISAAC_TO_TEENSY[isaac_idx] = teensy_idx
ISAAC_TO_TEENSY = [3, 0, 9, 6, 4, 1, 10, 7, 5, 2, 11, 8]
TEENSY_TO_ISAAC = [ISAAC_TO_TEENSY.index(i) for i in range(NUM_JOINTS)]
JOINT_SIGN = [1, 1, 1, 1, -1, -1, 1, 1, 1, 1, -1, -1]

# Packed little-endian binary formats matching #pragma pack(1) in robot_icd.h
CMD_STRUCT = struct.Struct("<HHBB12h12h12h12h12hH")
TEL_STRUCT = struct.Struct("<HI12h12h12h12b4h3hHIH")

assert CMD_STRUCT.size == 128, f"CommandPacket size mismatch: {CMD_STRUCT.size}"
assert TEL_STRUCT.size == 112, f"TelemetryPacket size mismatch: {TEL_STRUCT.size}"

def crc16_ccitt(data: bytes, init: int = 0xFFFF) -> int:
    crc = init
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if (crc & 0x8000) else (crc << 1) & 0xFFFF
    return crc

def cobs_encode(data: bytes) -> bytes:
    out = bytearray()
    code_idx = 0
    out.append(0)
    code = 1
    for b in data:
        if b == 0:
            out[code_idx] = code
            code_idx = len(out)
            out.append(0)
            code = 1
        else:
            out.append(b)
            code += 1
            if code == 0xFF:
                out[code_idx] = code
                code_idx = len(out)
                out.append(0)
                code = 1
    out[code_idx] = code
    out.append(0)  # Frame delimiter
    return bytes(out)

def cobs_decode(frame: bytes) -> bytes:
    if not frame or frame[-1] != 0:
        raise ValueError("Missing COBS 0x00 frame delimiter")
    raw = frame[:-1]
    out = bytearray()
    idx = 0
    while idx < len(raw):
        code = raw[idx]
        if code == 0 or idx + code > len(raw) + 1:
            raise ValueError("Corrupt COBS frame")
        idx += 1
        out.extend(raw[idx : idx + code - 1])
        idx += code - 1
        if code < 0xFF and idx < len(raw):
            out.append(0)
    return bytes(out)

def _clamp_i16(val: float) -> int:
    return max(-32768, min(32767, int(round(val))))

def pack_command(seq: int, timestamp_ms: int, mode: int, flags: int,
                 q_des: List[float], dq_des: List[float],
                 kp: List[float], kd: List[float], tau_ff: List[float]) -> bytes:
    q_i = [_clamp_i16(v * SCALE_POS_RAD) for v in q_des]
    dq_i = [_clamp_i16(v * SCALE_VEL_RAD_S) for v in dq_des]
    kp_i = [_clamp_i16(v * SCALE_KP) for v in kp]
    kd_i = [_clamp_i16(v * SCALE_KD) for v in kd]
    tau_i = [_clamp_i16(max(-MAX_TORQUE_NM, min(MAX_TORQUE_NM, v)) * SCALE_TAU_NM) for v in tau_ff]
    payload_no_crc = struct.pack("<HHBB12h12h12h12h12h", seq & 0xFFFF, timestamp_ms & 0xFFFF,
                                 mode & 0xFF, flags & 0xFF, *q_i, *dq_i, *kp_i, *kd_i, *tau_i)
    crc = crc16_ccitt(payload_no_crc)
    return payload_no_crc + struct.pack("<H", crc)

def unpack_command(buf: bytes) -> Tuple[bool, tuple]:
    if len(buf) != CMD_STRUCT.size:
        return False, ()
    calc = crc16_ccitt(buf[:-2])
    fields = CMD_STRUCT.unpack(buf)
    return (calc == fields[-1]), fields
