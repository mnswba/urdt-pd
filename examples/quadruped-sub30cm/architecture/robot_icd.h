#pragma once
/**
 * SINGLE SOURCE OF TRUTH — SUB-30CM 12-DOF QDD QUADRUPED BINARY ICD (v1.0)
 * Owned by: Dept 2 (System Architecture & Integration Lead)
 * Verified by: python verifiers/check_icd_sync.py
 *
 * Coordinate Standard: ROS REP-103 (+X Forward, +Y Left, +Z Up), Right-Hand Rule
 * Quaternion Layout:   [x, y, z, w]
 * Physical Order:      [FR_HAA, FR_HFE, FR_KFE, FL_HAA, FL_HFE, FL_KFE,
 *                       RR_HAA, RR_HFE, RR_KFE, RL_HAA, RL_HFE, RL_KFE]
 * CAN Mapping:         CAN1 -> IDs 1..4 | CAN2 -> IDs 5..8 | CAN3 -> IDs 9..12
 */

#include <stdint.h>

namespace robot_icd {

constexpr uint8_t  NUM_JOINTS         = 12;
constexpr uint8_t  NUM_CAN_BUSES      = 3;
constexpr uint8_t  MOTORS_PER_BUS     = 4;
constexpr uint32_t CAN_BAUD_BPS       = 1000000;
constexpr uint16_t WATCHDOG_MS        = 40;

// Fixed-point SI scaling factors
constexpr float SCALE_POS_RAD         = 4000.0f;  // int16: +-8.19 rad (0.014 deg res)
constexpr float SCALE_VEL_RAD_S       = 500.0f;   // int16: +-65.5 rad/s
constexpr float SCALE_TAU_NM          = 1000.0f;  // int16: +-32.767 Nm
constexpr float SCALE_KP              = 100.0f;   // int16: 0..327.67 Nm/rad
constexpr float SCALE_KD              = 1000.0f;  // int16: 0..32.767 Nms/rad
constexpr float SCALE_QUAT            = 10000.0f; // int16: +-1.0000
constexpr float SCALE_GYRO_RAD_S      = 1000.0f;  // int16: +-32.767 rad/s

// Safety & Thermal Limits (SteadyWin GIM4305-10 V1.1, 6S 24V)
constexpr float MAX_TORQUE_NM         = 3.50f;
constexpr float SAFE_DAMP_KD          = 0.35f;
constexpr int8_t TEMP_WARN_C          = 65;
constexpr int8_t TEMP_DERATE_C        = 75;
constexpr int8_t TEMP_CUTOFF_C        = 85;
constexpr uint16_t VBUS_MIN_MV        = 20400;    // 3.4V/cell x 6S
constexpr uint16_t VBUS_MAX_MV        = 28500;    // Regen clamp ceiling

// Isaac Lab (type-grouped: HAA[4], HFE[4], KFE[4] in FL,FR,RL,RR) -> Teensy (leg-grouped: FR,FL,RR,RL)
constexpr uint8_t ISAAC_TO_TEENSY[NUM_JOINTS] = {
    3, 0, 9, 6,    // HAA: FL->3, FR->0, RL->9, RR->6
    4, 1, 10, 7,   // HFE: FL->4, FR->1, RL->10, RR->7
    5, 2, 11, 8    // KFE: FL->5, FR->2, RL->11, RR->8
};

constexpr int8_t JOINT_SIGN[NUM_JOINTS] = {
    1,  1,  1,     // FR: HAA, HFE, KFE
    1, -1, -1,     // FL: mirrored pitch axes
    1,  1,  1,     // RR: HAA, HFE, KFE
    1, -1, -1      // RL: mirrored pitch axes
};

enum ModeFlags : uint8_t {
    MODE_PASSIVE_DAMP = 0x00,
    MODE_MIT_CONTROL  = 0x01,
    MODE_SINGLE_JOINT = 0x02,
    MODE_ESTOP_LOCK   = 0xFF
};

enum FaultBits : uint32_t {
    FAULT_NONE        = 0x00000000,
    FAULT_WATCHDOG    = (1u << 0),
    FAULT_CAN1_ERR    = (1u << 1),
    FAULT_CAN2_ERR    = (1u << 2),
    FAULT_CAN3_ERR    = (1u << 3),
    FAULT_IMU_ERR     = (1u << 4),
    FAULT_TEMP_WARN   = (1u << 5),
    FAULT_TEMP_CUTOFF = (1u << 6),
    FAULT_VBUS_UNDER  = (1u << 7),
    FAULT_VBUS_OVER   = (1u << 8),
    FAULT_ESTOP       = (1u << 9)
};

#pragma pack(push, 1)

// Exact 128-byte Jetson -> Teensy Command Packet (COBS-framed over USB-CDC)
struct CommandPacket {
    uint16_t seq;
    uint16_t timestamp_ms;
    uint8_t  mode;
    uint8_t  flags;
    int16_t  q_des[NUM_JOINTS];
    int16_t  dq_des[NUM_JOINTS];
    int16_t  kp[NUM_JOINTS];
    int16_t  kd[NUM_JOINTS];
    int16_t  tau_ff[NUM_JOINTS];
    uint16_t crc16;
};

// Exact 112-byte Teensy -> Jetson Telemetry Packet (COBS-framed over USB-CDC)
struct TelemetryPacket {
    uint16_t seq;
    uint32_t timestamp_us;
    int16_t  q_act[NUM_JOINTS];
    int16_t  dq_act[NUM_JOINTS];
    int16_t  tau_act[NUM_JOINTS];
    int8_t   temp_c[NUM_JOINTS];
    int16_t  quat_xyzw[4];
    int16_t  gyro_rpy[3];
    uint16_t v_bus_mv;
    uint32_t fault_mask;
    uint16_t crc16;
};

#pragma pack(pop)

static_assert(sizeof(CommandPacket) == 128, "CommandPacket MUST be 128 bytes");
static_assert(sizeof(TelemetryPacket) == 112, "TelemetryPacket MUST be 112 bytes");

} // namespace robot_icd
