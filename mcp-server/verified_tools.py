"""Tool definitions for the verified calculators, material references and the project library."""
import engcalc
import library
import materials
import specs

N = {"type": "number"}


def _obj(props, required):
    return {"type": "object", "properties": props, "required": required}


VERIFIED = " Verified calculator: returns formula, assumptions, textbook source and an independent cross-check where one exists."

TOOLS = [
    {
        "name": "section_properties",
        "description": "Area, second moment of area I, section modulus and polar moment for rectangle, circle, tube or I-beam sections (mm in, mm⁴ and m⁴ out)." + VERIFIED,
        "inputSchema": _obj(
            {
                "shape": {"type": "string", "enum": ["rectangle", "circle", "tube", "i_beam"]},
                "width_mm": {**N, "description": "rectangle width, or I-beam flange width"},
                "height_mm": {**N, "description": "rectangle height (bending direction), or I-beam total height"},
                "diameter_mm": N,
                "inner_diameter_mm": N,
                "web_thickness_mm": N,
                "flange_thickness_mm": N,
            },
            ["shape"],
        ),
    },
    {
        "name": "beam_simply_supported",
        "description": "Simply supported beam with a point load anywhere and/or a uniform load: reactions, max moment, max stress, max deflection, factor of safety." + VERIFIED,
        "inputSchema": _obj(
            {
                "length_m": N, "e_gpa": N, "i_m4": N, "point_load_n": N,
                "load_position_m": {**N, "description": "distance of the point load from the left support (default mid-span)"},
                "udl_n_per_m": N, "c_m": {**N, "description": "distance from neutral axis to outer fibre"}, "yield_mpa": N,
            },
            ["length_m", "e_gpa", "i_m4"],
        ),
    },
    {
        "name": "beam_cantilever",
        "description": "Cantilever with a tip load and/or uniform load: root moment, stress, tip deflection, factor of safety." + VERIFIED,
        "inputSchema": _obj({"length_m": N, "e_gpa": N, "i_m4": N, "tip_load_n": N, "udl_n_per_m": N, "c_m": N, "yield_mpa": N}, ["length_m", "e_gpa", "i_m4"]),
    },
    {
        "name": "column_buckling",
        "description": "Critical buckling load (Euler or J.B. Johnson) for a column with given end conditions; safety factor if axial_load_n is given." + VERIFIED,
        "inputSchema": _obj(
            {
                "length_m": N, "e_gpa": N, "i_m4": N, "area_m2": N,
                "end_condition": {"type": "string", "enum": ["pinned_pinned", "fixed_free", "fixed_pinned", "fixed_fixed"]},
                "yield_mpa": N, "axial_load_n": N,
                "use_design_k": {"type": "boolean", "description": "true (default) = AISC recommended K; false = theoretical K"},
            },
            ["length_m", "e_gpa", "i_m4", "area_m2"],
        ),
    },
    {
        "name": "shaft_torsion",
        "description": "Shear stress and twist angle of a solid or hollow round shaft under torque." + VERIFIED,
        "inputSchema": _obj({"torque_nm": N, "outer_diameter_mm": N, "inner_diameter_mm": N, "length_m": N, "g_gpa": N, "yield_shear_mpa": N}, ["torque_nm", "outer_diameter_mm"]),
    },
    {
        "name": "bolt_preload",
        "description": "Metric bolt: thread stress area, preload from tightening torque (T = K·F·d), % of proof load, and the torque for 75% of proof." + VERIFIED,
        "inputSchema": _obj(
            {
                "nominal_diameter_mm": N, "pitch_mm": N, "torque_nm": N, "k_factor": N,
                "property_class": {"type": "string", "enum": ["4.6", "5.8", "8.8", "10.9", "12.9"]}, "proof_strength_mpa": N,
            },
            ["nominal_diameter_mm", "pitch_mm"],
        ),
    },
    {
        "name": "natural_frequency_cantilever",
        "description": "First natural frequency of a uniform cantilever beam, optionally with a tip mass." + VERIFIED,
        "inputSchema": _obj({"length_m": N, "e_gpa": N, "i_m4": N, "mass_per_length_kg_m": N, "tip_mass_kg": N}, ["length_m", "e_gpa", "i_m4", "mass_per_length_kg_m"]),
    },
    {
        "name": "pressure_vessel",
        "description": "Closed cylinder under internal pressure: thick-wall (Lamé) hoop, axial and von Mises stress, with the thin-wall value for comparison." + VERIFIED,
        "inputSchema": _obj({"pressure_mpa": N, "inner_diameter_mm": N, "wall_mm": N, "yield_mpa": N}, ["pressure_mpa", "inner_diameter_mm", "wall_mm"]),
    },
    {
        "name": "fatigue_goodman",
        "description": "Infinite-life fatigue safety factor (modified Goodman, Gerber for comparison) from alternating and mean stress." + VERIFIED,
        "inputSchema": _obj(
            {"alternating_stress_mpa": N, "mean_stress_mpa": N, "ultimate_mpa": N, "endurance_limit_mpa": N, "marin_factor": {**N, "description": "product of Marin factors (surface, size, ...), default 1"}, "yield_mpa": N},
            ["alternating_stress_mpa", "mean_stress_mpa", "ultimate_mpa"],
        ),
    },
    {
        "name": "gear_lewis_bending",
        "description": "Spur gear tooth bending stress by the Lewis equation with the Barth velocity factor (20° full depth)." + VERIFIED,
        "inputSchema": _obj({"tangential_force_n": N, "module_mm": N, "face_width_mm": N, "teeth": {"type": "integer"}, "pitch_line_velocity_m_s": N, "allowable_stress_mpa": N}, ["tangential_force_n", "module_mm", "face_width_mm", "teeth"]),
    },
    {
        "name": "conduction_wall",
        "description": "Steady 1-D heat flow through a layered wall with optional convection on both sides; interface temperatures." + VERIFIED,
        "inputSchema": _obj(
            {
                "layers": {"type": "array", "items": {"type": "object", "properties": {"thickness_m": N, "k_w_mk": N}, "required": ["thickness_m", "k_w_mk"]}},
                "area_m2": N, "t_hot_c": N, "t_cold_c": N, "h_hot_w_m2k": N, "h_cold_w_m2k": N,
            },
            ["layers", "area_m2", "t_hot_c", "t_cold_c"],
        ),
    },
    {
        "name": "wire_voltage_drop",
        "description": "Voltage drop, % drop and power loss of a two-wire copper DC circuit (area in mm² or AWG)." + VERIFIED,
        "inputSchema": _obj({"current_a": N, "one_way_length_m": N, "supply_v": N, "area_mm2": N, "awg": {"type": "integer"}, "temperature_c": N}, ["current_a", "one_way_length_m", "supply_v"]),
    },
    {
        "name": "rc_filter",
        "description": "First-order RC filter: time constant and cut-off frequency." + VERIFIED,
        "inputSchema": _obj({"resistance_ohm": N, "capacitance_f": N}, ["resistance_ohm", "capacitance_f"]),
    },
    {
        "name": "reliability_series",
        "description": "Mission reliability and MTBF of components in series (constant failure rates)." + VERIFIED,
        "inputSchema": _obj({"mtbf_hours": {"type": "array", "items": N}, "mission_hours": N}, ["mtbf_hours", "mission_hours"]),
    },
    {
        "name": "get_material",
        "description": "Reference properties (E, G, density, yield, ultimate, conductivity, CTE) for common metals and printed plastics, with the basis of each value.",
        "inputSchema": _obj({"name": {"type": "string", "description": "e.g. 6061-T6, 304, PLA, Ti-6Al-4V"}}, ["name"]),
    },
    {
        "name": "list_materials",
        "description": "List the materials available in the reference table.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "search_library",
        "description": "Search the user's own reference library (books, standards, papers, datasheets, notes in the project's library/, datasheets/, references/ and docs/ folders, plus configured folders). Returns snippets with file and page citations. Search this before the web.",
        "inputSchema": _obj({"query": {"type": "string"}, "max_results": {"type": "integer"}, "workspace_dir": {"type": "string"}, "extra_folders": {"type": "array", "items": {"type": "string"}}}, ["query"]),
    },
]

SCENARIO = {"type": "object", "properties": {"name": {"type": "string"}, "when": {"type": "string"}, "then": {"type": "string"}}, "required": ["when", "then"]}
WS = {"workspace_dir": {"type": "string"}}

TOOLS += [
    {
        "name": "req_add",
        "description": "Add a requirement to the baseline (requirements/<area>.md). It must use SHALL, be measurable, name a verification method (Test/Analysis/Inspection/Demonstration), an owner engineer and at least one WHEN/THEN acceptance scenario; otherwise nothing is written and the issues are returned.",
        "inputSchema": _obj(
            {
                "title": {"type": "string"}, "statement": {"type": "string", "description": "One binding sentence with SHALL and a measurable limit"},
                "verification": {"type": "string", "enum": ["Test", "Analysis", "Inspection", "Demonstration"]},
                "owner": {"type": "string", "enum": ["ROBIN", "NASH", "ABDUL", "LEO", "ALAN", "WADE", "MANDY", "Dr. DU"]},
                "acceptance": {"type": "array", "items": SCENARIO}, "area": {"type": "string", "description": "file name, e.g. power, locomotion (default system)"},
                "rationale": {"type": "string"}, "status": {"type": "string", "enum": ["Draft", "Baselined"]}, "req_id": {"type": "string"}, **WS,
            },
            ["title", "statement", "verification", "owner", "acceptance"],
        ),
    },
    {"name": "req_list", "description": "List the requirements baseline (id, title, area, owner, verification, status, statement).", "inputSchema": _obj({"area": {"type": "string"}, **WS}, [])},
    {
        "name": "req_validate",
        "description": "Check every requirement: SHALL wording, measurable criterion, no vague words, one SHALL each, verification method, owner, status, WHEN/THEN acceptance, unique ids. strict=true also needs rationale and measurable THEN results.",
        "inputSchema": _obj({"strict": {"type": "boolean"}, **WS}, []),
    },
    {
        "name": "change_new",
        "description": "Open an engineering change package (ECR) in changes/<name>/ with proposal, requirements delta (ADDED/MODIFIED/REMOVED), design and task checklist.",
        "inputSchema": _obj({"name": {"type": "string", "description": "kebab-case"}, "why": {"type": "string"}, "what_changes": {"type": "string"}, "affected_requirements": {"type": "array", "items": {"type": "string"}}, **WS}, ["name", "why", "what_changes"]),
    },
    {"name": "change_list", "description": "List open and archived change packages with task progress.", "inputSchema": _obj({**WS}, [])},
    {"name": "change_validate", "description": "Validate a change package: delta format and quality, ids against the baseline, task progress, readiness to archive.", "inputSchema": _obj({"name": {"type": "string"}, **WS}, ["name"])},
    {
        "name": "change_archive",
        "description": "Approve a validated change whose tasks are all ticked: merge its requirement delta into the baseline and move it to changes/archive (ECR becomes ECO).",
        "inputSchema": _obj({"name": {"type": "string"}, **WS}, ["name"]),
    },
]

DISPATCH = {
    "section_properties": engcalc.section_properties,
    "beam_simply_supported": engcalc.beam_simply_supported,
    "beam_cantilever": engcalc.beam_cantilever,
    "column_buckling": engcalc.column_buckling,
    "shaft_torsion": engcalc.shaft_torsion,
    "bolt_preload": engcalc.bolt_preload,
    "natural_frequency_cantilever": engcalc.natural_frequency_cantilever,
    "pressure_vessel": engcalc.pressure_vessel,
    "fatigue_goodman": engcalc.fatigue_goodman,
    "gear_lewis_bending": engcalc.gear_lewis_bending,
    "conduction_wall": engcalc.conduction_wall,
    "wire_voltage_drop": engcalc.wire_voltage_drop,
    "rc_filter": engcalc.rc_filter,
    "reliability_series": engcalc.reliability_series,
    "get_material": materials.get_material,
    "list_materials": materials.list_materials,
    "search_library": library.search_library,
    "req_add": specs.req_add,
    "req_list": specs.req_list,
    "req_validate": specs.req_validate,
    "change_new": specs.change_new,
    "change_list": specs.change_list,
    "change_validate": specs.change_validate,
    "change_archive": specs.change_archive,
}
