export interface ProjectBudgets {
  mass_max_kg: number | null;
  mass_allocated_kg: number | null;
  cost_cap_usd: number | null;
  cost_allocated_usd: number | null;
  power_avg_w: number | null;
  power_peak_w: number | null;
  runtime_target_min: number | null;
}

export interface ProjectState {
  schema_version: string;
  project_name: string;
  domain_pack: string;
  welcomed: boolean;
  active_engineer: string;
  active_phase: string;
  user_experience_mode: string;
  gates_passed: string[];
  budgets: ProjectBudgets;
  owned_assets: string[];
  locked_reqs: string[];
  last_updated: string;
}

export interface CommsTicket {
  id: string;
  type: string;
  phase: string;
  from: string;
  to: string;
  cc: string;
  iter: number;
  status: string;
  summary: string;
}

export interface DecisionRecord {
  adr_id: string;
  date: string;
  dept: string;
  decision: string;
  rejected_alternatives: string;
  reason: string;
  status: string;
}

export interface EngineerProfile {
  name: string;
  icon: string;
  deptNumber: number;
  phase: string;
  shortRole: string;
  role: string;
  skillSlug: string;
  tagline: string;
}

export interface WorkspaceSnapshot {
  hasWorkspaceFolder: boolean;
  workspaceRoot: string | null;
  initialized: boolean;
  state: ProjectState;
  openTickets: CommsTicket[];
  recentDecisions: DecisionRecord[];
  stateFilePath: string | null;
  commsLogPath: string | null;
  decisionLogPath: string | null;
  flowchartPath: string | null;
}

export interface IntakeUpdatePayload {
  project_name: string;
  domain_pack: string;
  cost_cap_usd: number | null;
  mass_max_kg: number | null;
}

export const DOMAIN_PACKS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "none", label: "General Hardware / Mechatronics" },
  { id: "pack-legged-robotics", label: "Legged Robotics (QDD / Isaac Lab)" },
  { id: "pack-uav-drones", label: "UAV & Aerial Drones" },
  { id: "pack-consumer-iot", label: "Consumer & Industrial IoT" },
  { id: "pack-thermal-systems", label: "Thermal & Cooling Systems" },
];

export const ENGINEERS: ReadonlyArray<EngineerProfile> = [
  {
    name: "ROBIN",
    icon: "🧭",
    deptNumber: 1,
    phase: "P1",
    shortRole: "Systems",
    role: "Systems Engineering Lead",
    skillSlug: "urdt-dept1-systems",
    tagline: "Reality Gatekeeper — ConOps, SMART REQ-xxx, BOM + 25% margin & NO-GO",
  },
  {
    name: "NASH",
    icon: "🏗️",
    deptNumber: 2,
    phase: "P2",
    shortRole: "Arch",
    role: "System Architecture & CCB Chair",
    skillSlug: "urdt-dept2-architecture",
    tagline: "Seam Guardian — REP-103, 5 budgets, binary ICDs, DFMEA & Gate 2 Freeze",
  },
  {
    name: "ABDUL",
    icon: "📐",
    deptNumber: 3,
    phase: "P2",
    shortRole: "CAD/Sim",
    role: "CAD & Simulation Engineer",
    skillSlug: "urdt-dept3-cad-sim",
    tagline: "Physics Skeptic — Shigley FEA, thermal/heatsink sizing & Isaac Lab 3.0 RL",
  },
  {
    name: "LEO",
    icon: "🔧",
    deptNumber: 4,
    phase: "P3A",
    shortRole: "Mech",
    role: "Mechanical Engineer",
    skillSlug: "urdt-dept4-mechanical",
    tagline: "Shop Floor Realist — DFMA, FDM fiber orientation, 1D tolerances & assembly",
  },
  {
    name: "ALAN",
    icon: "⚡",
    deptNumber: 5,
    phase: "P3B",
    shortRole: "Elec",
    role: "Electrical & Power Engineer",
    skillSlug: "urdt-dept5-electrical",
    tagline: "Smoke Preventer — Datasheet pinouts, isolation, regen, IPC-2221 & CAN",
  },
  {
    name: "WADE",
    icon: "💻",
    deptNumber: 6,
    phase: "P4",
    shortRole: "FW/SW",
    role: "Firmware & Software Engineer",
    skillSlug: "urdt-dept6-firmware-sw",
    tagline: "Determinism Purist — Real-time C++, COBS+CRC16, 40 ms watchdog & ROS 2",
  },
  {
    name: "MANDY",
    icon: "🛡️",
    deptNumber: 7,
    phase: "P5",
    shortRole: "QC/Test",
    role: "Quality Control & Test Engineer",
    skillSlug: "urdt-dept7-qc-test",
    tagline: "Professional Skeptic — Early VVQ, 100% RTM & Tier 1-4 safety grading",
  },
  {
    name: "Dr. DU",
    icon: "🚀",
    deptNumber: 8,
    phase: "P6",
    shortRole: "Ops",
    role: "Product Sustaining & Ops Lead",
    skillSlug: "urdt-dept8-sustaining",
    tagline: "Field Realist — v1.0 SHA freeze, 1-page Pre-Flight SOPs & 5-Why CAPA",
  },
];
