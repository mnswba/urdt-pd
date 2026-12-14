import { ENGINEERS, EngineerProfile } from "../types";

/**
 * Picks the single engineer who owns a question, so only that person answers.
 *
 * Order: a manual pin from the engineer picker, then an explicit mention ("@ABDUL", "LEO, …"),
 * then keyword ownership, then the previous owner for short follow-ups, then ROBIN (systems lead)
 * for project-level or unclear questions. The answering model can still correct a wrong pick
 * with the hand_off tool.
 */

const OWNERSHIP: Record<string, RegExp[]> = {
  ROBIN: [
    /\brequirements?\b/, /\bbudget\b/, /\bcost cap\b/, /\bscope\b/, /\bconops\b/, /\bconcept of operations\b/, /\bmission\b/,
    /\bfeasib/, /\bno[- ]?go\b/, /\broadmap\b/, /\bschedule\b/, /\btimeline\b/, /\bmilestones?\b/, /\bproject plan\b/,
    /\bpresentation\b/, /\b(ppt|pptx|slides?|deck)\b/, /\bproposal\b/, /\bpriorit/, /\btrade[- ]?(off|study)\b/, /\bwho (can|should)\b/,
  ],
  NASH: [
    /\barchitecture\b/, /\binterfaces?\b/, /\bicd\b/, /\bblock diagram\b/, /\bsystem diagram\b/, /\bintegration\b/,
    /\bchange (control|request)\b/, /\becr\b/, /\beco\b/, /\bccb\b/, /\bgate ?2\b/, /\bdesign freeze\b/, /\bfmea\b/, /\brisk (register|analysis)\b/,
    /\brep-?103\b/, /\bcoordinate frames?\b/, /\btf tree\b/, /\bsubsystems?\b/, /\bmass budget\b/, /\bpower budget\b/,
  ],
  ABDUL: [
    /\bcad\b/, /\bsolidworks\b/, /\bfusion( 360)?\b/, /\bonshape\b/, /\bfreecad\b/, /\bopenscad\b/, /\bcatia\b/, /\binventor\b/, /\b3d model/,
    /\bsimulat/, /\bfea\b/, /\bfinite element\b/, /\bstress\b/, /\bstrain\b/, /\bdeflection\b/, /\bbeam\b/, /\bbending\b/, /\bbuckling\b/,
    /\btorque\b/, /\binertia\b/, /\bthermal\b/, /\bheat ?sink\b/, /\bheat\b/, /\bcfd\b/, /\bisaac\b/, /\burdf\b/, /\bmujoco\b/, /\bgazebo\b/,
    /\bmotor sizing\b/, /\bkinematics?\b/, /\bdynamics\b/, /\bgear ratio\b/, /\bfactor of safety\b/, /\byield\b/,
  ],
  LEO: [
    /\bmechanical\b/, /\b3d[- ]?print/, /\bprinting\b/, /\bcnc\b/, /\bmachin(e|ing)\b/, /\btolerances?\b/, /\bfits?\b/, /\bbearings?\b/,
    /\bfasteners?\b/, /\bscrews?\b/, /\bbolts?\b/, /\bassembly\b/, /\bdfm\b/, /\bdfa\b/, /\bdfma\b/, /\bsheet metal\b/, /\bweld/, /\bbracket\b/,
    /\bchassis\b/, /\benclosure\b/, /\bhousing\b/, /\baluminum\b/, /\baluminium\b/, /\b(pla|petg|abs|nylon)\b/, /\binfill\b/, /\bshop\b/,
  ],
  ALAN: [
    /\belectrical\b/, /\belectronics?\b/, /\bpower supply\b/, /\bbattery\b/, /\blipo\b/, /\bvoltage\b/, /\bcurrent\b/, /\bamps?\b/, /\bwires?\b/,
    /\bwiring\b/, /\bharness\b/, /\bpcb\b/, /\bschematic\b/, /\bkicad\b/, /\baltium\b/, /\bconnectors?\b/, /\bfuses?\b/, /\bbms\b/,
    /\bregulator\b/, /\bbuck\b/, /\bboost\b/, /\bmotor driver\b/, /\besc\b/, /\bcan ?bus\b/, /\bpinouts?\b/, /\bdatasheet\b/, /\bemi\b/,
    /\bground(ing)?\b/, /\bmosfet\b/, /\bpower rail\b/, /\bcharg(er|ing)\b/,
  ],
  WADE: [
    /\bfirmware\b/, /\bsoftware\b/, /\bcode\b/, /\bc\+\+/, /\bpython\b/, /\bros ?2?\b/, /\bmicrocontroller\b/, /\bmcu\b/, /\bstm32\b/,
    /\besp32\b/, /\barduino\b/, /\bteensy\b/, /\bjetson\b/, /\braspberry pi\b/, /\blinux\b/, /\brtos\b/, /\buart\b/, /\bi2c\b/, /\bspi\b/,
    /\bapi\b/, /\bcompile\b/, /\bflash(ing)?\b/, /\bwatchdog\b/, /\balgorithm\b/, /\bcontrol loop\b/, /\bpid\b/, /\bgait\b/, /\bpolicy\b/,
    /\bscript\b/, /\bbug\b/, /\bdebug\b/,
  ],
  MANDY: [
    /\btest(s|ing)?\b/, /\bverif(y|ication)\b/, /\bvalidat/, /\bqa\b/, /\bqc\b/, /\binspection\b/, /\bsafety\b/, /\bcompliance\b/,
    /\bcertif/, /\btest plan\b/, /\brtm\b/, /\btraceability\b/, /\bacceptance\b/, /\bbench test\b/, /\btest log\b/, /\bpass\/fail\b/,
  ],
  "Dr. DU": [
    /\brelease\b/, /\bproduction\b/, /\bmass produc/, /\bsuppliers?\b/, /\bspares?\b/, /\bfield (failure|issue|return)/, /\bmaintenance\b/,
    /\bsustaining\b/, /\bcapa\b/, /\broot cause\b/, /\b5[- ]?whys?\b/, /\brma\b/, /\bsops?\b/, /\bpre[- ]?flight\b/, /\blaunch\b/,
    /\blifecycle\b/, /\bobsolescence\b/, /\bwarranty\b/,
  ],
};

/**
 * Terms that clearly belong to one department. They count three times as much as the general
 * keywords above, so "bending stress in a PLA bracket" goes to the analyst (ABDUL), not the shop (LEO).
 */
const STRONG: Record<string, RegExp[]> = {
  ROBIN: [/\bcontingency\b/, /\bbudget cap\b/, /\bgo\/no[- ]go\b/, /\bconcept of operations\b/, /\bscope\b/],
  NASH: [/\b(power|mass|system|link|timing) budget\b/, /\binterface control\b/, /\bicd\b/, /\bdesign freeze\b/, /\bblock diagram\b/],
  ABDUL: [
    /\bbending stress\b/, /\bsimply supported\b/, /\bcantilever\b/, /\bdeflection\b/, /\bbuckling\b/, /\bnatural frequenc/, /\bvibration\b/,
    /\bresonan/, /\bsecond moment\b/, /\bmoment of (area|inertia)\b/, /\bsection modulus\b/, /\bfea\b/, /\bsimulat/, /\bheat flow\b/,
    /\bconduction\b/, /\bconvection\b/, /\bheat ?sink\b/, /\bthermal resistance\b/,
  ],
  LEO: [
    /\bshaft\b/, /\bgears?\b/, /\bfatigue\b/, /\bbolts?\b/, /\bpreload\b/, /\btightening\b/, /\bpressure vessel\b/, /\bcylinder\b/,
    /\bhoop stress\b/, /\bweld/, /\bsprings?\b/, /\bkeyway\b/, /\btolerance stack/, /\bfasteners?\b/,
  ],
  ALAN: [
    /\bfilter\b/, /\bcut-?off frequency\b/, /\bcapacitor\b/, /\bresistors?\b/, /\bled\b/, /\bvoltage drop\b/, /\bohms?\b/,
    /\bcircuit\b/, /\bcurrent[- ]sense\b/, /\badc\b/, /\bcan bus\b/, /\bbus load\b/, /\bawg\b/, /\blipo\b/, /\bbattery\b/,
  ],
  WADE: [/\bwatchdog\b/, /\btimer\b/, /\binterrupt\b/, /\bprescaler\b/, /\bcontrol loop\b/, /\bloop period\b/, /\buart\b/, /\bfirmware\b/, /\bros ?2\b/],
  MANDY: [/\breliability\b/, /\bsurviv/, /\bmission\b/, /\bsuccess[- ]run\b/, /\bconfidence\b/, /\bcpk\b/, /\bprocess capability\b/, /\bstandard deviation\b/, /\btest plan\b/, /\bsample size\b/],
  "Dr. DU": [/\bin the field\b/, /\bfield (data|failures?|returns?)\b/, /\bavailability\b/, /\bmttr\b/, /\brepair\b/, /\bobserved mtbf\b/, /\bcapa\b/, /\broot cause\b/],
};

const MENTION_PATTERNS: Array<{ name: string; re: RegExp }> = ENGINEERS.map((e) => ({
  name: e.name,
  re: e.name === "Dr. DU" ? /(^|[\s@,])(dr\.?\s*du)\b/i : new RegExp(`(^|[\\s@,])${e.name.toLowerCase()}\\b`, "i"),
}));

/** A new product or project idea always starts with ROBIN's intake, even mid-conversation. */
const NEW_PROJECT_RE =
  /\b(i (want|would like|plan|am planning|'m planning) to (build|make|design|create|develop)|(new|another) (project|product|idea|design)|let'?s (build|make|design|create)|help me (build|make|design|create) (a|an|my))\b/i;

const FOLLOW_UP_RE = /^(yes|yeah|yep|no|nope|ok|okay|sure|go ahead|do it|continue|and|also|then|what about|why|how about|thanks|thank you|correct|right|please|its correct|it's correct)\b/i;

export interface RouteDecision {
  engineer: EngineerProfile;
  reason: string;
}

function byName(name: string): EngineerProfile {
  return ENGINEERS.find((e) => e.name === name) || ENGINEERS[0];
}

/** Finds an engineer addressed by name: "@ABDUL …", "LEO, can you …", "Ask ALAN to …". */
export function findMention(text: string): EngineerProfile | null {
  const t = text.trim();
  if (/(^|\s)@(all|team|everyone)\b/i.test(t)) {
    return byName("ROBIN");
  }
  // An @mention anywhere wins; a bare name counts only near the start, to avoid "a beam like Leo's".
  for (const m of MENTION_PATTERNS) {
    const at = new RegExp(`@${m.name.replace(/[.\s]/g, (c) => (c === "." ? "\\.?" : "\\s*"))}\\b`, "i");
    if (at.test(t)) {
      return byName(m.name);
    }
  }
  const head = t.slice(0, 40);
  for (const m of MENTION_PATTERNS) {
    if (m.re.test(head)) {
      return byName(m.name);
    }
  }
  return null;
}

export function scoreOwnership(text: string): Array<{ name: string; score: number }> {
  const t = text.toLowerCase();
  return Object.entries(OWNERSHIP)
    .map(([name, res]) => ({
      name,
      score: res.reduce((n, re) => n + (re.test(t) ? 1 : 0), 0) + (STRONG[name] || []).reduce((n, re) => n + (re.test(t) ? 3 : 0), 0),
    }))
    .sort((a, b) => b.score - a.score);
}

export function routeMessage(text: string, opts: { pinned?: string | null; previous?: string | null } = {}): RouteDecision {
  if (opts.pinned) {
    const eng = ENGINEERS.find((e) => e.name === opts.pinned);
    if (eng) {
      return { engineer: eng, reason: "chosen in the engineer picker" };
    }
  }
  const mention = findMention(text);
  if (mention) {
    return { engineer: mention, reason: /@(all|team|everyone)\b/i.test(text) ? "team-wide question, answered by the systems lead" : "addressed by name" };
  }
  if (NEW_PROJECT_RE.test(text) && scoreOwnership(text)[0].score < 3) {
    return { engineer: byName("ROBIN"), reason: "new project idea" };
  }
  const scores = scoreOwnership(text);
  const top = scores[0];
  const words = text.trim().split(/\s+/).length;
  if (top.score > 0) {
    const tied = scores.filter((s) => s.score === top.score).map((s) => s.name);
    if (opts.previous && tied.includes(opts.previous)) {
      return { engineer: byName(opts.previous), reason: "follow-up in their area" };
    }
    if (tied.length > 1 && tied.includes("ROBIN") && top.score === 1) {
      return { engineer: byName("ROBIN"), reason: "spans several departments" };
    }
    const eng = byName(tied[0]);
    return { engineer: eng, reason: `${eng.shortRole.toLowerCase()} question` };
  }
  if (opts.previous && (words <= 12 || FOLLOW_UP_RE.test(text.trim()))) {
    return { engineer: byName(opts.previous), reason: "follow-up" };
  }
  return { engineer: byName("ROBIN"), reason: "project-level question" };
}
